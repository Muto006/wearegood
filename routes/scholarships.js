const express = require('express');
const router = express.Router();
const { db } = require('../config/database');
const { requireAuth } = require('../middleware/auth');
const { checkPermission } = require('../middleware/rbac');
const { formatDate, formatMoney } = require('../utils/helpers');

// Tüm burs ve sponsorluk işlemleri için kimlik doğrulama zorunlu
router.use(requireAuth);

// 1. Bursiyer (Öğrenci) Burslarını Listeleme
router.get('/', checkPermission('projects:read', 'projects:full'), (req, res) => {
    try {
        const scholarships = db.prepare(`
            SELECT s.*, c.name as student_name, c.phone as student_phone, c.email as student_email
            FROM scholarships s
            INNER JOIN contacts c ON s.student_contact_id = c.id
            ORDER BY s.id DESC
        `).all();

        // Dropdown için tüm aktif cariler
        const contacts = db.prepare('SELECT id, name FROM contacts WHERE is_active = 1 ORDER BY name ASC').all();

        res.render('scholarships/students', {
            title: 'Bursiyer Yönetimi',
            scholarships,
            contacts,
            formatDate,
            formatMoney
        });
    } catch (error) {
        console.error('Bursiyerler listelenirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Bursiyer listesi yüklenemedi.'
        });
    }
});

// 2. Yeni Burs Tanımlama
router.post('/', checkPermission('projects:full'), (req, res) => {
    const { student_contact_id, education_level, school_name, gpa, monthly_amount, currency, start_date, end_date, notes } = req.body;

    if (!student_contact_id || !monthly_amount) {
        return res.status(400).send('Öğrenci cari kartı ve burs miktarı zorunludur.');
    }

    db.exec('BEGIN');
    try {
        const studentId = parseInt(student_contact_id);
        const amount = parseFloat(monthly_amount);
        const sGPA = gpa ? parseFloat(gpa) : null;
        const sDate = start_date || null;
        const eDate = end_date || null;

        // Öğrenci rolünü otomatik ekle
        db.prepare("INSERT OR IGNORE INTO contact_roles (contact_id, role) VALUES (?, 'ogrenci')").run(studentId);

        // Burs kaydı oluştur
        db.prepare(`
            INSERT INTO scholarships (
                student_contact_id, education_level, school_name, gpa, monthly_amount, currency, status, start_date, end_date, notes
            ) VALUES (?, ?, ?, ?, ?, ?, 'aktif', ?, ?, ?)
        `).run(studentId, education_level, school_name, sGPA, amount, currency || 'TRY', sDate, eDate, notes);

        db.exec('COMMIT');
        res.redirect('/burslar');
    } catch (error) {
        db.exec('ROLLBACK');
        console.error('Burs tanımlanırken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Burs tanımı oluşturulamadı.'
        });
    }
});

// 3. Burs Durum Güncelleme
router.post('/:id/durum', checkPermission('projects:full'), (req, res) => {
    const scholarshipId = parseInt(req.params.id);
    const { status } = req.body;

    if (!['aktif', 'askida', 'tamamlandi'].includes(status)) {
        return res.status(400).send('Geçersiz durum değeri.');
    }

    try {
        db.prepare('UPDATE scholarships SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(status, scholarshipId);
        res.redirect('/burslar');
    } catch (error) {
        console.error('Burs durumu güncellenirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Burs durumu güncellenemedi.'
        });
    }
});

// 3b. Burs Sözleşmesi Silme
router.post('/:id/sil', checkPermission('projects:full'), (req, res) => {
    const scholarshipId = parseInt(req.params.id);
    db.exec('BEGIN');
    try {
        // İlişkili sponsorluk kayıtlarında linki kaldıralım
        db.prepare('UPDATE sponsorships SET scholarship_id = NULL WHERE scholarship_id = ?').run(scholarshipId);
        // İlişkili tahakkukları silelim
        db.prepare('DELETE FROM scholarship_accruals WHERE scholarship_id = ?').run(scholarshipId);
        // Burs kaydını silelim
        db.prepare('DELETE FROM scholarships WHERE id = ?').run(scholarshipId);

        db.exec('COMMIT');
        res.redirect('/burslar');
    } catch (error) {
        db.exec('ROLLBACK');
        console.error('Bursiyer silinirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Bursiyer sözleşmesi silinemedi.'
        });
    }
});

// 4. Burs Tahakkuk Takip Sayfası
router.get('/tahakkuk', checkPermission('projects:read', 'projects:full'), (req, res) => {
    const today = new Date();
    const currentPeriod = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
    const period = req.query.period || currentPeriod;

    try {
        // Seçilen döneme ait tahakkuklar
        const accruals = db.prepare(`
            SELECT sa.*, s.monthly_amount, s.currency as scholarship_currency, c.name as student_name,
                   w.currency as wallet_currency, ag.name as wallet_name, u_a.full_name as approved_by_name
            FROM scholarship_accruals sa
            INNER JOIN scholarships s ON sa.scholarship_id = s.id
            INNER JOIN contacts c ON s.student_contact_id = c.id
            LEFT JOIN wallets w ON sa.paid_wallet_id = w.id
            LEFT JOIN account_groups ag ON w.account_group_id = ag.id
            LEFT JOIN users u_a ON sa.approved_by = u_a.id
            WHERE sa.period = ?
            ORDER BY c.name ASC
        `).all(period);

        // Ödeme yapılabilecek aktif cüzdanlar
        const wallets = db.prepare(`
            SELECT w.id, w.currency, w.current_balance, ag.name as group_name
            FROM wallets w
            INNER JOIN account_groups ag ON w.account_group_id = ag.id
            WHERE w.is_active = 1
            ORDER BY ag.name ASC, w.currency ASC
        `).all();

        res.render('scholarships/accruals', {
            title: 'Burs Tahakkuk ve Ödemeleri',
            accruals,
            wallets,
            period,
            formatDate,
            formatMoney
        });
    } catch (error) {
        console.error('Burs tahakkukları listelenirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Tahakkuk listesi yüklenemedi.'
        });
    }
});

// 5. Burs Tahakkuku Oluşturma (Belirli Dönem İçin Toplu)
router.post('/tahakkuk/olustur', checkPermission('projects:full'), (req, res) => {
    const { period } = req.body;

    if (!period) {
        return res.status(400).send('Dönem bilgisi (YYYY-MM) zorunludur.');
    }

    try {
        // Aktif bursları bul
        const activeScholarships = db.prepare("SELECT * FROM scholarships WHERE status = 'aktif'").all();
        let createdCount = 0;

        db.exec('BEGIN');
        for (const s of activeScholarships) {
            // Dönem kontrolü (Zaten var mı?)
            const existing = db.prepare('SELECT id FROM scholarship_accruals WHERE scholarship_id = ? AND period = ?').get(s.id, period);
            if (!existing) {
                db.prepare(`
                    INSERT INTO scholarship_accruals (scholarship_id, period, amount, currency, status)
                    VALUES (?, ?, ?, ?, 'bekliyor')
                `).run(s.id, period, s.monthly_amount, s.currency);
                createdCount++;
            }
        }
        db.exec('COMMIT');

        res.redirect(`/burslar/tahakkuk?period=${period}`);
    } catch (error) {
        db.exec('ROLLBACK');
        console.error('Tahakkuk oluşturulurken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Burs tahakkukları oluşturulamadı.'
        });
    }
});

// 6. Toplu Burs Ödemesi (Kasa Cüzdanından Toplu Çıkış)
router.post('/tahakkuk/ode', checkPermission('projects:full'), (req, res) => {
    const { accrual_ids, wallet_id, period } = req.body;

    if (!accrual_ids || !wallet_id) {
        return res.status(400).render('errors/500', {
            title: 'Hata',
            error: 'Ödenecek burslar ve ödeme cüzdanı seçimi zorunludur.'
        });
    }

    // Gelen ID'leri diziye dönüştür (Tek bir seçimde string, çoklu seçimde array gelebilir)
    const ids = Array.isArray(accrual_ids) ? accrual_ids.map(Number) : [Number(accrual_ids)];
    const walletId = parseInt(wallet_id);
    const userId = req.session.user.id;

    db.exec('BEGIN');
    try {
        // Ödeme yapılacak cüzdanı al
        const wallet = db.prepare('SELECT w.*, ag.fund_type FROM wallets w INNER JOIN account_groups ag ON w.account_group_id = ag.id WHERE w.id = ?').get(walletId);
        if (!wallet) {
            throw new Error('Ödeme yapılacak cüzdan bulunamadı.');
        }

        // Ödenecek tahakkukları çek
        const placeholders = ids.map(() => '?').join(',');
        const accruals = db.prepare(`
            SELECT sa.*, s.student_contact_id
            FROM scholarship_accruals sa
            INNER JOIN scholarships s ON sa.scholarship_id = s.id
            WHERE sa.id IN (${placeholders}) AND sa.status = 'bekliyor'
        `).all(...ids);

        if (accruals.length === 0) {
            throw new Error('Ödeme yapılabilecek bekleyen tahakkuk kaydı bulunamadı.');
        }

        // Fıkhi Denetim (Zekat Uygunluğu)
        if (wallet.fund_type === 'zekat') {
            for (const a of accruals) {
                const student = db.prepare('SELECT is_zakat_eligible FROM contacts WHERE id = ?').get(a.student_contact_id);
                if (!student || student.is_zakat_eligible !== 1) {
                    throw new Error('Ödeme yapılacak öğrenciler arasında zekat almaya uygun olmayanlar tespit edildi! Zekat kasasından bu gruba toplu ödeme yapılamaz.');
                }
            }
        }

        // Toplam tutar ve para birimi doğrulaması
        let totalAmount = 0;
        for (const a of accruals) {
            if (a.currency !== wallet.currency) {
                throw new Error(`Cüzdan para birimi (${wallet.currency}) ile ödenecek burs para birimi (${a.currency}) uyuşmuyor!`);
            }
            totalAmount += a.amount;
        }

        // Bakiye kontrolü
        if (wallet.current_balance < totalAmount) {
            throw new Error(`Cüzdanda yetersiz bakiye! Mevcut: ${formatMoney(wallet.current_balance, wallet.currency)}, Gerekli: ${formatMoney(totalAmount, wallet.currency)}`);
        }

        // Burs Ödemesi gider işlem türünü bul
        let txType = db.prepare("SELECT id FROM transaction_types WHERE name = 'Burs Ödemesi' AND direction = 'gider'").get();
        const txTypeId = txType ? txType.id : null;

        // Cüzdan bakiyesini düş
        db.prepare('UPDATE wallets SET current_balance = current_balance - ? WHERE id = ?').run(totalAmount, walletId);

        // Her bir tahakkuku öde ve finansal işlemi at
        const insertTx = db.prepare(`
            INSERT INTO transactions (
                wallet_id, direction, amount, transaction_type_id, 
                contact_id, description, is_locked, transaction_date, created_by
            ) VALUES (?, 'gider', ?, ?, ?, ?, 1, DATE('now'), ?)
        `);

        const updateAccrual = db.prepare(`
            UPDATE scholarship_accruals SET
                status = 'odendi',
                paid_wallet_id = ?,
                paid_at = CURRENT_TIMESTAMP,
                approved_by = ?
            WHERE id = ?
        `);

        for (const a of accruals) {
            // Finansal hareket kaydı
            insertTx.run(
                walletId, a.amount, txTypeId, a.student_contact_id,
                `Burs Ödemesi - Dönem: ${a.period}`,
                userId
            );

            // Tahakkuk durum güncellemesi
            updateAccrual.run(walletId, userId, a.id);
        }

        db.exec('COMMIT');
        res.redirect(`/burslar/tahakkuk?period=${period || ''}`);
    } catch (error) {
        db.exec('ROLLBACK');
        console.error('Burs ödemesi yapılırken hata:', error);
        res.status(400).render('errors/500', {
            title: 'Ödeme Başarısız',
            error: error.message || 'Toplu burs ödemesi gerçekleştirilemedi.'
        });
    }
});

// 7. Sponsorlar / Hamilik Sözleşmeleri
router.get('/sponsorlar', checkPermission('projects:read', 'projects:full'), (req, res) => {
    try {
        // Aktif hamilik / sponsorluk sözleşmeleri
        const sponsorships = db.prepare(`
            SELECT sp.*, c_s.name as sponsor_name, c_s.phone as sponsor_phone, c_b.name as beneficiary_name,
                   s.monthly_amount as scholarship_amount, s.currency as scholarship_currency, p.name as project_name,
                   (SELECT MAX(transaction_date) FROM transactions t 
                    WHERE t.contact_id = sp.sponsor_contact_id AND t.direction = 'gelir') as last_pay_date
            FROM sponsorships sp
            INNER JOIN contacts c_s ON sp.sponsor_contact_id = c_s.id
            LEFT JOIN contacts c_b ON sp.beneficiary_contact_id = c_b.id
            LEFT JOIN scholarships s ON sp.scholarship_id = s.id
            LEFT JOIN projects p ON sp.project_id = p.id
            ORDER BY sp.id DESC
        `).all();

        // Dropdown'lar için veriler
        const donors = db.prepare('SELECT id, name FROM contacts WHERE is_active = 1 ORDER BY name ASC').all();
        const students = db.prepare('SELECT id, name FROM contacts WHERE is_active = 1 ORDER BY name ASC').all();
        const scholarships = db.prepare(`
            SELECT s.id, c.name as student_name, s.monthly_amount, s.currency
            FROM scholarships s
            INNER JOIN contacts c ON s.student_contact_id = c.id
            WHERE s.status = 'aktif'
        `).all();
        const projects = db.prepare("SELECT id, name FROM projects WHERE status = 'devam'").all();

        res.render('scholarships/sponsors', {
            title: 'Hamilik & Sponsorluk',
            sponsorships,
            donors,
            students,
            scholarships,
            projects,
            formatDate,
            formatMoney
        });
    } catch (error) {
        console.error('Sponsorlar listelenirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Sponsorluk listesi yüklenemedi.'
        });
    }
});

// 8. Yeni Hamilik / Sponsorluk Sözleşmesi Ekleme
router.post('/sponsorlar', checkPermission('projects:full'), (req, res) => {
    const { 
        sponsor_contact_id, beneficiary_type, beneficiary_contact_id, 
        scholarship_id, project_id, monthly_amount, currency, payment_day, start_date, end_date, notes 
    } = req.body;

    if (!sponsor_contact_id || !monthly_amount) {
        return res.status(400).send('Sponsor ve aylık ödeme miktarı zorunludur.');
    }

    db.exec('BEGIN');
    try {
        const sponsorId = parseInt(sponsor_contact_id);
        const amount = parseFloat(monthly_amount);
        const payDay = payment_day ? parseInt(payment_day) : 1;
        const sDate = start_date || null;
        const eDate = end_date || null;

        let bContactId = beneficiary_contact_id ? parseInt(beneficiary_contact_id) : null;
        let sId = scholarship_id ? parseInt(scholarship_id) : null;
        let pId = project_id ? parseInt(project_id) : null;

        // Eğer burs/öğrenci seçildiyse burs kartı üzerinden öğrenciyi bul
        if (sId) {
            const sch = db.prepare('SELECT student_contact_id FROM scholarships WHERE id = ?').get(sId);
            if (sch) {
                bContactId = sch.student_contact_id;
            }
        }

        // Sponsor rolünü otomatik ata
        db.prepare("INSERT OR IGNORE INTO contact_roles (contact_id, role) VALUES (?, 'bagisci')").run(sponsorId);

        // Sözleşmeyi kaydet
        db.prepare(`
            INSERT INTO sponsorships (
                sponsor_contact_id, beneficiary_contact_id, scholarship_id, project_id,
                monthly_amount, currency, payment_day, status, start_date, end_date, notes
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 'aktif', ?, ?, ?)
        `).run(sponsorId, bContactId, sId, pId, amount, currency || 'TRY', payDay, sDate, eDate, notes);

        db.exec('COMMIT');
        res.redirect('/burslar/sponsorlar');
    } catch (error) {
        db.exec('ROLLBACK');
        console.error('Sponsorship eklenirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Sponsorluk taahhüdü oluşturulamadı.'
        });
    }
});

// 9. Sponsorluk Sözleşme Durumu Güncelleme
router.post('/sponsorlar/:id/durum', checkPermission('projects:full'), (req, res) => {
    const sponsorshipId = parseInt(req.params.id);
    const { status } = req.body;

    if (!['aktif', 'askida', 'tamamlandi'].includes(status)) {
        return res.status(400).send('Geçersiz durum değeri.');
    }

    try {
        db.prepare('UPDATE sponsorships SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(status, sponsorshipId);
        res.redirect('/burslar/sponsorlar');
    } catch (error) {
        console.error('Sözleşme durumu güncellenirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Sözleşme durumu güncellenemedi.'
        });
    }
});

module.exports = router;
