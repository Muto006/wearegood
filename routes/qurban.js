const express = require('express');
const router = express.Router();
const { db } = require('../config/database');
const { requireAuth } = require('../middleware/auth');
const { checkPermission } = require('../middleware/rbac');
const { formatDate, formatMoney } = require('../utils/helpers');

// Tüm kurban işlemleri için kimlik doğrulama zorunlu
router.use(requireAuth);

// 1. Kurban Kayıtları Listeleme
router.get('/', checkPermission('projects:read', 'projects:full'), (req, res) => {
    try {
        const records = db.prepare(`
            SELECT qr.*, c.name as donor_name, c.phone as donor_phone, p.name as project_name
            FROM qurban_records qr
            INNER JOIN contacts c ON qr.donor_contact_id = c.id
            LEFT JOIN projects p ON qr.project_id = p.id
            ORDER BY qr.id DESC
        `).all();

        // Dropdown'lar için veriler
        const donors = db.prepare('SELECT id, name FROM contacts WHERE is_active = 1 ORDER BY name ASC').all();
        const projects = db.prepare("SELECT id, name FROM projects WHERE status = 'devam' ORDER BY name ASC").all();
        const wallets = db.prepare(`
            SELECT w.id, w.currency, w.current_balance, ag.name as group_name
            FROM wallets w
            INNER JOIN account_groups ag ON w.account_group_id = ag.id
            WHERE w.is_active = 1
            ORDER BY ag.name ASC, w.currency ASC
        `).all();

        // İstatistikleri hesapla
        const stats = db.prepare(`
            SELECT 
                COUNT(*) as total_count,
                SUM(share_count) as total_shares,
                SUM(CASE WHEN slaughter_date IS NOT NULL THEN share_count ELSE 0 END) as slaughtered_shares,
                SUM(CASE WHEN is_delivered = 1 THEN share_count ELSE 0 END) as delivered_shares,
                SUM(total_amount) as total_amount
            FROM qurban_records
        `).get();

        res.render('qurban/index', {
            title: 'Kurban Vekalet ve Hisse Yönetimi',
            records,
            donors,
            projects,
            wallets,
            stats: stats || { total_count: 0, total_shares: 0, slaughtered_shares: 0, delivered_shares: 0, total_amount: 0 },
            formatDate,
            formatMoney
        });
    } catch (error) {
        console.error('Kurban kayıtları yüklenirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Kurban kayıtları yüklenemedi.'
        });
    }
});

// 2. Yeni Kurban Kaydı Ekleme (Finans Entegrasyonlu)
router.post('/', checkPermission('projects:full'), (req, res) => {
    const { 
        donor_contact_id, project_id, animal_type, share_count, 
        amount_per_share, payment_status, wallet_id, slaughter_location, notes 
    } = req.body;

    if (!donor_contact_id || !share_count || !amount_per_share) {
        return res.status(400).send('Bağışçı, hisse adedi ve hisse bedeli alanları zorunludur.');
    }

    const donorId = parseInt(donor_contact_id);
    const projId = project_id ? parseInt(project_id) : null;
    const count = parseInt(share_count);
    const price = parseFloat(amount_per_share);
    const totalAmount = count * price;
    const payStatus = payment_status || 'bekliyor';
    const walletId = wallet_id ? parseInt(wallet_id) : null;
    const userId = req.session.user.id;

    db.exec('BEGIN');
    try {
        // Bağışçı rolünü otomatik ekle
        db.prepare("INSERT OR IGNORE INTO contact_roles (contact_id, role) VALUES (?, 'bagisci')").run(donorId);

        // Kurban kaydı ekle
        const result = db.prepare(`
            INSERT INTO qurban_records (
                donor_contact_id, project_id, animal_type, share_count, amount_per_share,
                total_amount, payment_status, slaughter_location, is_delivered, notes
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
        `).run(donorId, projId, animal_type, count, price, totalAmount, payStatus, slaughter_location, notes);

        // Eğer ödeme 'odendi' yapıldıysa ve cüzdan seçildiyse finansal hareket ekle
        if (payStatus === 'odendi' && walletId) {
            const wallet = db.prepare('SELECT * FROM wallets WHERE id = ?').get(walletId);
            if (!wallet) {
                throw new Error('Ödeme yapılacak cüzdan bulunamadı.');
            }

            // Kurban Bağışı işlem türünü al
            let txType = db.prepare("SELECT id FROM transaction_types WHERE name = 'Kurban Bağışı' AND direction = 'gelir'").get();
            const txTypeId = txType ? txType.id : null;

            // Cüzdan bakiyesini arttır
            db.prepare('UPDATE wallets SET current_balance = current_balance + ? WHERE id = ?').run(totalAmount, walletId);

            // Gelir hareketi ekle
            db.prepare(`
                INSERT INTO transactions (
                    wallet_id, direction, amount, transaction_type_id, 
                    contact_id, project_id, description, is_locked, transaction_date, created_by
                ) VALUES (?, 'gelir', ?, ?, ?, ?, ?, 1, DATE('now'), ?)
            `).run(
                walletId, totalAmount, txTypeId, donorId, projId,
                `Kurban Vekalet Bağışı - Tür: ${animal_type || 'Belirtilmemiş'} (${count} Hisse)`,
                userId
            );

            // Projenin toplanan bütçesini güncelle
            if (projId) {
                db.prepare('UPDATE projects SET collected_amount = collected_amount + ? WHERE id = ?').run(totalAmount, projId);
            }
        }

        db.exec('COMMIT');
        res.redirect('/kurban');
    } catch (error) {
        db.exec('ROLLBACK');
        console.error('Kurban vekaleti kaydedilirken hata:', error);
        res.status(400).render('errors/500', {
            title: 'Kayıt Başarısız',
            error: error.message || 'Kurban kaydı oluşturulamadı.'
        });
    }
});

// 3. Kurban Kesim Bilgisi Ekleme
router.post('/:id/kesim', checkPermission('projects:full'), (req, res) => {
    const recordId = parseInt(req.params.id);
    const { slaughter_date, slaughter_location } = req.body;

    if (!slaughter_date) {
        return res.status(400).send('Kesim tarihi zorunludur.');
    }

    try {
        db.prepare(`
            UPDATE qurban_records
            SET slaughter_date = ?, slaughter_location = ?, updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
        `).run(slaughter_date, slaughter_location || 'Merkez Kesimhane', recordId);

        res.redirect('/kurban');
    } catch (error) {
        console.error('Kesim bilgisi güncellenirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Kesim bilgileri güncellenemedi.'
        });
    }
});

// 4. Kurban Teslimat Bilgisi Ekleme
router.post('/:id/teslim', checkPermission('projects:full'), (req, res) => {
    const recordId = parseInt(req.params.id);

    try {
        db.prepare(`
            UPDATE qurban_records
            SET is_delivered = 1, updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
        `).run(recordId);

        res.redirect('/kurban');
    } catch (error) {
        console.error('Teslimat durumu güncellenirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Teslimat durumu güncellenemedi.'
        });
    }
});

// 5. Kurban Vekalet Kaydı Silme
router.post('/:id/sil', checkPermission('projects:full'), (req, res) => {
    const recordId = parseInt(req.params.id);

    try {
        db.prepare('DELETE FROM qurban_records WHERE id = ?').run(recordId);
        res.redirect('/kurban');
    } catch (error) {
        console.error('Kurban kaydı silinirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Kurban kaydı silinemedi.'
        });
    }
});

module.exports = router;
