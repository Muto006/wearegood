const express = require('express');
const router = express.Router();
const { db } = require('../config/database');
const { requireAuth } = require('../middleware/auth');
const { checkPermission } = require('../middleware/rbac');
const { formatMoney, formatDate } = require('../utils/helpers');
const multer = require('multer');
const path = require('path');
const fs = require('fs');

// Tüm İK işlemleri için kimlik doğrulama zorunlu
router.use(requireAuth);

// ==========================================
// MULTER ÖZLÜK DOSYA YÜKLEME AYARLARI
// ==========================================
const storage = multer.diskStorage({
    destination: function (req, file, cb) {
        const uploadDir = './public/uploads';
        if (!fs.existsSync(uploadDir)) {
            fs.mkdirSync(uploadDir, { recursive: true });
        }
        cb(null, uploadDir);
    },
    filename: function (req, file, cb) {
        const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e9);
        cb(null, 'ozluk-' + uniqueSuffix + path.extname(file.originalname));
    }
});
const upload = multer({ 
    storage: storage,
    limits: { fileSize: 5 * 1024 * 1024 } // Maksimum 5MB
});

// ==========================================
// 1. PERSONEL LİSTELEME
// ==========================================
router.get('/personel', checkPermission('hr:read', 'hr:full'), (req, res) => {
    try {
        // Aktif personelleri çek
        const employees = db.prepare(`
            SELECT e.*, c.name as name, c.phone as phone, c.email as email, d.name as department_name
            FROM employees e
            INNER JOIN contacts c ON e.contact_id = c.id
            LEFT JOIN departments d ON e.department_id = d.id
            WHERE e.is_active = 1
            ORDER BY c.name ASC
        `).all();

        // Departmanlar listesi (Dropdown için)
        const departments = db.prepare('SELECT * FROM departments WHERE is_active = 1 ORDER BY name ASC').all();

        // Henüz personel kartı açılmamış olan cariler (Employee rolü atamak üzere)
        // Kolaylık için tüm cariler seçilebilir, ama zaten personel olanlar elenirse daha iyi olur
        const contacts = db.prepare(`
            SELECT id, name FROM contacts 
            WHERE is_active = 1 
            AND id NOT IN (SELECT contact_id FROM employees WHERE is_active = 1)
            ORDER BY name ASC
        `).all();

        res.render('hr/employees', {
            title: 'Personel Yönetimi',
            employees,
            departments,
            contacts,
            formatMoney,
            formatDate
        });
    } catch (error) {
        console.error('Personel listesi yüklenirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Personel listesi yüklenemedi.'
        });
    }
});

// Yeni Personel Ekleme
router.post('/personel', checkPermission('hr:full'), upload.single('file'), (req, res) => {
    const { contact_id, position, department_id, start_date, contract_end_date, monthly_salary, salary_currency, notes } = req.body;

    if (!contact_id || !position || !monthly_salary || !start_date) {
        return res.status(400).send('Eksik zorunlu alanlar var.');
    }

    try {
        const contactId = parseInt(contact_id);
        const deptId = department_id ? parseInt(department_id) : null;
        const salary = parseFloat(monthly_salary);
        const filePath = req.file ? '/uploads/' + req.file.filename : null;
        const cEndDate = contract_end_date || null;

        db.exec('BEGIN');

        // Personel tablosuna ekle
        db.prepare(`
            INSERT INTO employees (
                contact_id, position, department_id, start_date, 
                contract_end_date, monthly_salary, salary_currency, 
                notes, file_path, is_active
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
        `).run(contactId, position, deptId, start_date, cEndDate, salary, salary_currency || 'TRY', notes, filePath);

        // Cari karta otomatik olarak 'mutevelli' (varsayılan) veya personel olarak bir rol eklemek istenirse:
        // Veritabanı contact_roles tablosunda role enum kısıtlaması var: 'bagisci', 'tedarikci', 'mutevelli', 'ogrenci', 'ihtiyac_sahibi'
        // Personel, cari tablosunda Mütevelli veya diğer cari olarak bulunabilir. Rol eklemiyoruz, direkt employees tablosundaki kayıt yetiyor.
        
        db.exec('COMMIT');
        res.redirect('/ik/personel');
    } catch (error) {
        db.exec('ROLLBACK');
        console.error('Personel eklenirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Personel kartı oluşturulamadı.'
        });
    }
});

// ==========================================
// 2. PERSONEL DETAY VE ÖZLÜK SAYFASI
// ==========================================
router.get('/personel/:id', checkPermission('hr:read', 'hr:full'), (req, res) => {
    const employeeId = parseInt(req.params.id);

    try {
        const employee = db.prepare(`
            SELECT e.*, c.name as name, c.phone as phone, c.email as email, 
                   c.address as address, c.city as city, c.iban as iban, d.name as department_name
            FROM employees e
            INNER JOIN contacts c ON e.contact_id = c.id
            LEFT JOIN departments d ON e.department_id = d.id
            WHERE e.id = ?
        `).get(employeeId);

        if (!employee) {
            return res.status(404).render('errors/404', { title: 'Personel Bulunamadı' });
        }

        // Departmanlar listesi (Düzenleme dropdown'ı için)
        const departments = db.prepare('SELECT * FROM departments WHERE is_active = 1 ORDER BY name ASC').all();

        // Maaş Bordroları Geçmişi
        const payrolls = db.prepare(`
            SELECT p.*, w.currency as wallet_currency, ag.name as group_name
            FROM payrolls p
            LEFT JOIN wallets w ON p.paid_wallet_id = w.id
            LEFT JOIN account_groups ag ON w.account_group_id = ag.id
            WHERE p.employee_id = ?
            ORDER BY p.period DESC, p.id DESC
        `).all(employeeId);

        res.render('hr/employee-detail', {
            title: employee.name,
            employee,
            departments,
            payrolls,
            formatMoney,
            formatDate
        });
    } catch (error) {
        console.error('Personel detay yüklenirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Personel detayları yüklenemedi.'
        });
    }
});

// Personel Düzenleme
router.post('/personel/:id/duzenle', checkPermission('hr:full'), upload.single('file'), (req, res) => {
    const employeeId = parseInt(req.params.id);
    const { position, department_id, start_date, contract_end_date, monthly_salary, salary_currency, notes } = req.body;

    if (!position || !monthly_salary || !start_date) {
        return res.status(400).send('Eksik zorunlu alanlar var.');
    }

    try {
        const deptId = department_id ? parseInt(department_id) : null;
        const salary = parseFloat(monthly_salary);
        const cEndDate = contract_end_date || null;
        
        let updateSql = `
            UPDATE employees SET
                position = ?, department_id = ?, start_date = ?, 
                contract_end_date = ?, monthly_salary = ?, salary_currency = ?, 
                notes = ?, updated_at = CURRENT_TIMESTAMP
        `;
        const params = [position, deptId, start_date, cEndDate, salary, salary_currency, notes];

        if (req.file) {
            updateSql += `, file_path = ?`;
            params.push('/uploads/' + req.file.filename);
        }

        updateSql += ` WHERE id = ?`;
        params.push(employeeId);

        db.prepare(updateSql).run(params);
        res.redirect(`/ik/personel/${employeeId}`);
    } catch (error) {
        console.error('Personel güncellenirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Personel bilgileri güncellenemedi.'
        });
    }
});

// Personel Pasifleştirme (Silme)
router.post('/personel/:id/sil', checkPermission('hr:full'), (req, res) => {
    const employeeId = parseInt(req.params.id);

    try {
        db.prepare('UPDATE employees SET is_active = 0 WHERE id = ?').run(employeeId);
        res.redirect('/ik/personel');
    } catch (error) {
        console.error('Personel silinirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Personel kartı pasifleştirilemedi.'
        });
    }
});

// ==========================================
// 3. MAAŞ BORDRO VE TAHAKKUK YÖNETİMİ
// ==========================================
router.get('/bordro', checkPermission('hr:read', 'hr:full'), (req, res) => {
    try {
        // Dönem bazlı maaş tahakkuk özetlerini çek
        const payrollSummary = db.prepare(`
            SELECT period, 
                   COUNT(id) as total_staff,
                   SUM(CASE WHEN status = 'odendi' THEN 1 ELSE 0 END) as paid_staff,
                   SUM(CASE WHEN status = 'tahakkuk' THEN 1 ELSE 0 END) as pending_staff,
                   SUM(gross_amount) as total_gross
            FROM payrolls
            GROUP BY period
            ORDER BY period DESC
        `).all();

        // Ödeme yapılabilecek aktif cüzdanlar
        const wallets = db.prepare(`
            SELECT w.id, w.currency, ag.name as group_name, w.current_balance
            FROM wallets w
            INNER JOIN account_groups ag ON w.account_group_id = ag.id
            WHERE w.is_active = 1
            ORDER BY ag.name ASC, w.currency ASC
        `).all();

        // İlgili ayın detaylı bordro listesi (Query parametresi 'period' varsa)
        const selectedPeriod = req.query.period || '';
        let periodPayrolls = [];
        if (selectedPeriod) {
            periodPayrolls = db.prepare(`
                SELECT p.*, e.position, c.name as employee_name, c.iban as employee_iban
                FROM payrolls p
                INNER JOIN employees e ON p.employee_id = e.id
                INNER JOIN contacts c ON e.contact_id = c.id
                WHERE p.period = ?
                ORDER BY c.name ASC
            `).all(selectedPeriod);
        }

        res.render('hr/payroll', {
            title: 'Maaş Bordroları',
            payrollSummary,
            wallets,
            selectedPeriod,
            periodPayrolls,
            formatMoney,
            formatDate
        });
    } catch (error) {
        console.error('Bordro sayfası yüklenirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Bordro listesi yüklenemedi.'
        });
    }
});

// Maaş Dönemi Tahakkuk Oluşturma
router.post('/bordro/olustur', checkPermission('hr:full'), (req, res) => {
    const { period } = req.body; // Örn: "2026-06"

    if (!period || !/^\d{4}-\d{2}$/.test(period)) {
        return res.status(400).send('Geçersiz dönem formatı (YYYY-AA olmalıdır).');
    }

    db.exec('BEGIN');
    try {
        // Tüm aktif personelleri çek
        const employees = db.prepare('SELECT id, monthly_salary, salary_currency FROM employees WHERE is_active = 1').all();

        if (employees.length === 0) {
            throw new Error('Tahakkuk oluşturulacak aktif personel bulunamadı.');
        }

        const checkStmt = db.prepare('SELECT COUNT(*) as count FROM payrolls WHERE employee_id = ? AND period = ?');
        const insertStmt = db.prepare(`
            INSERT INTO payrolls (employee_id, period, gross_amount, currency, status)
            VALUES (?, ?, ?, ?, 'tahakkuk')
        `);

        let createdCount = 0;
        employees.forEach(emp => {
            // Zaten bu dönem için tahakkuk var mı kontrol et
            const existing = checkStmt.get(emp.id, period);
            if (existing.count === 0) {
                insertStmt.run(emp.id, period, emp.monthly_salary, emp.salary_currency);
                createdCount++;
            }
        });

        db.exec('COMMIT');
        res.redirect(`/ik/bordro?period=${period}`);
    } catch (error) {
        db.exec('ROLLBACK');
        console.error('Tahakkuk oluşturulurken hata:', error);
        res.status(400).render('errors/500', {
            title: 'Hata',
            error: error.message || 'Tahakkuk oluşturulamadı.'
        });
    }
});

// Bordro/Maaş Ödeme İşlemi
router.post('/bordro/:id/ode', checkPermission('hr:full'), (req, res) => {
    const payrollId = parseInt(req.params.id);
    const { wallet_id, exchange_rate } = req.body;

    if (!wallet_id) {
        return res.status(400).send('Ödeme yapılacak cüzdan seçilmelidir.');
    }

    const walletId = parseInt(wallet_id);
    const rate = exchange_rate ? parseFloat(exchange_rate) : 1.0;

    db.exec('BEGIN');
    try {
        // Bordro kaydını kontrol et
        const payroll = db.prepare(`
            SELECT p.*, c.name as employee_name, e.contact_id
            FROM payrolls p
            INNER JOIN employees e ON p.employee_id = e.id
            INNER JOIN contacts c ON e.contact_id = c.id
            WHERE p.id = ?
        `).get(payrollId);

        if (!payroll) {
            throw new Error('Maaş tahakkuk kaydı bulunamadı.');
        }

        if (payroll.status === 'odendi') {
            throw new Error('Bu maaş zaten ödenmiş durumdadır.');
        }

        // Cüzdan kontrolü
        const wallet = db.prepare('SELECT w.*, ag.name as group_name, ag.fund_type FROM wallets w INNER JOIN account_groups ag ON w.account_group_id = ag.id WHERE w.id = ?').get(walletId);
        if (!wallet) {
            throw new Error('Ödeme yapılacak cüzdan bulunamadı.');
        }

        if (wallet.fund_type === 'zekat') {
            throw new Error('Zekat kasasından idari gider veya personel maaşı ödenemez.');
        }

        // Ödenecek tutarın cüzdan cinsinden hesabı (Maaş USD, Cüzdan TRY ise rate girilir, Örn: 1 USD = 33.5 TRY)
        const paidAmount = payroll.gross_amount * rate;

        // Bakiye kontrolü
        if (wallet.current_balance < paidAmount) {
            throw new Error(`Cüzdanda (${wallet.group_name} - ${wallet.currency}) yeterli bakiye yok! Gereken: ${formatMoney(paidAmount, wallet.currency)}`);
        }

        // 1. Cüzdandan parayı düş
        db.prepare('UPDATE wallets SET current_balance = current_balance - ? WHERE id = ?').run(paidAmount, walletId);

        // 2. Finansal işlem kaydı oluştur (Maaş Ödemesi - Gider)
        // Varsayılan Maaş Ödemesi işlem tipini bul veya oluştur
        let txType = db.prepare("SELECT id FROM transaction_types WHERE name = 'Maaş Ödemesi' AND direction = 'gider'").get();
        const txTypeId = txType ? txType.id : null;

        const insertTx = db.prepare(`
            INSERT INTO transactions (
                wallet_id, direction, amount, transaction_type_id, 
                contact_id, description, is_locked, transaction_date, created_by
            ) VALUES (?, 'gider', ?, ?, ?, ?, 1, DATE('now'), ?)
        `);
        insertTx.run(
            walletId, paidAmount, txTypeId, payroll.contact_id,
            `${payroll.period} Dönemi Maaş Ödemesi - ${payroll.employee_name}`,
            req.session.user.id
        );

        // 3. Bordro kaydını güncelle
        db.prepare(`
            UPDATE payrolls SET
                status = 'odendi',
                paid_wallet_id = ?,
                paid_amount = ?,
                paid_currency = ?,
                exchange_rate = ?,
                paid_at = CURRENT_TIMESTAMP
            WHERE id = ?
        `).run(walletId, paidAmount, wallet.currency, rate, payrollId);

        db.exec('COMMIT');
        res.redirect(`/ik/bordro?period=${payroll.period}`);
    } catch (error) {
        db.exec('ROLLBACK');
        console.error('Maaş ödenirken hata:', error);
        res.status(400).render('errors/500', {
            title: 'Ödeme Başarısız',
            error: error.message || 'Maaş ödemesi gerçekleştirilemedi.'
        });
    }
});

module.exports = router;
