const express = require('express');
const router = express.Router();
const { db } = require('../config/database');
const { requireAuth } = require('../middleware/auth');
const { checkPermission } = require('../middleware/rbac');
const { formatDate, formatMoney } = require('../utils/helpers');

// Tüm demirbaş işlemleri için kimlik doğrulama zorunlu
router.use(requireAuth);

// 1. Demirbaş ve Zimmet Listesi
router.get('/demirbas', checkPermission('assets:read', 'assets:full'), (req, res) => {
    try {
        // Tüm demirbaşlar
        const assets = db.prepare('SELECT * FROM assets WHERE is_active = 1 ORDER BY id DESC').all();

        // Aktif ve geçmiş zimmet hareketleri
        const assignments = db.prepare(`
            SELECT aa.*, a.name as asset_name, a.barcode as asset_barcode, c.name as contact_name
            FROM asset_assignments aa
            INNER JOIN assets a ON aa.asset_id = a.id
            INNER JOIN contacts c ON aa.contact_id = c.id
            ORDER BY aa.id DESC
        `).all();

        // Dropdown'lar için cariler ve zimmetlenebilir demirbaşlar
        const contacts = db.prepare('SELECT id, name FROM contacts WHERE is_active = 1 ORDER BY name ASC').all();
        const availableAssets = db.prepare('SELECT id, name, barcode, available_quantity FROM assets WHERE is_active = 1 AND available_quantity > 0 ORDER BY name ASC').all();

        res.render('assets/inventory', {
            title: 'Demirbaş Envanter ve Zimmet Takibi',
            assets,
            assignments,
            contacts,
            availableAssets,
            formatDate,
            formatMoney
        });
    } catch (error) {
        console.error('Demirbaş listelenirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Demirbaş listesi yüklenemedi.'
        });
    }
});

// 2. Yeni Demirbaş Ekleme
router.post('/demirbas', checkPermission('assets:full'), (req, res) => {
    const { name, category, barcode, is_countable, quantity, location, purchase_date, purchase_cost, notes } = req.body;

    if (!name || !barcode) {
        return res.status(400).send('Demirbaş adı ve barkod numarası zorunludur.');
    }

    try {
        const qty = quantity ? parseInt(quantity) : 1;
        const countable = is_countable ? 1 : 0;
        const cost = purchase_cost ? parseFloat(purchase_cost) : null;
        const pDate = purchase_date || null;

        // Barkod benzersizlik kontrolü
        const existing = db.prepare('SELECT id FROM assets WHERE barcode = ?').get(barcode);
        if (existing) {
            return res.status(400).render('errors/500', {
                title: 'Hata',
                error: 'Bu barkod numarası ile kayıtlı başka bir demirbaş bulunmaktadır.'
            });
        }

        db.prepare(`
            INSERT INTO assets (
                name, category, barcode, is_countable, quantity, available_quantity, status, location, purchase_date, purchase_cost, notes, is_active
            ) VALUES (?, ?, ?, ?, ?, ?, 'stokta', ?, ?, ?, ?, 1)
        `).run(name, category, barcode, countable, qty, qty, location, pDate, cost, notes);

        res.redirect('/varliklar/demirbas');
    } catch (error) {
        console.error('Demirbaş eklenirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Demirbaş kaydı oluşturulamadı.'
        });
    }
});

// 3. Demirbaş Zimmetleme (Teslim Etme)
router.post('/demirbas/zimmet', checkPermission('assets:full'), (req, res) => {
    const { asset_id, contact_id, assignment_date, condition_at_assignment, notes } = req.body;

    if (!asset_id || !contact_id || !assignment_date) {
        return res.status(400).send('Demirbaş seçimi, kişi seçimi ve zimmet tarihi zorunludur.');
    }

    const assetId = parseInt(asset_id);
    const contactId = parseInt(contact_id);
    const userId = req.session.user.id;

    db.exec('BEGIN');
    try {
        const asset = db.prepare('SELECT * FROM assets WHERE id = ?').get(assetId);
        if (!asset) {
            throw new Error('Demirbaş bulunamadı.');
        }

        if (asset.available_quantity <= 0) {
            throw new Error('Seçilen demirbaşın stokta kullanılabilir adedi bulunmamaktadır.');
        }

        // Zimmet kaydı oluştur
        db.prepare(`
            INSERT INTO asset_assignments (
                asset_id, contact_id, assignment_date, condition_at_assignment, notes, is_returned, created_by
            ) VALUES (?, ?, ?, ?, ?, 0, ?)
        `).run(assetId, contactId, assignment_date, condition_at_assignment, notes, userId);

        // Demirbaş stok miktarını düş
        db.prepare('UPDATE assets SET available_quantity = available_quantity - 1, status = CASE WHEN available_quantity - 1 = 0 THEN \'zimmetli\' ELSE status END WHERE id = ?').run(assetId);

        db.exec('COMMIT');
        res.redirect('/varliklar/demirbas');
    } catch (error) {
        db.exec('ROLLBACK');
        console.error('Zimmetleme hatası:', error);
        res.status(400).render('errors/500', {
            title: 'İşlem Başarısız',
            error: error.message || 'Zimmet kaydı oluşturulamadı.'
        });
    }
});

// 4. Demirbaş İade Alma
router.post('/demirbas/iade/:id', checkPermission('assets:full'), (req, res) => {
    const assignmentId = parseInt(req.params.id);
    const { return_date, condition_at_return, notes } = req.body;

    db.exec('BEGIN');
    try {
        const assignment = db.prepare('SELECT * FROM asset_assignments WHERE id = ? AND is_returned = 0').get(assignmentId);
        if (!assignment) {
            throw new Error('Aktif zimmet kaydı bulunamadı.');
        }

        const retDate = return_date || new Date().toISOString().substring(0, 10);

        // Zimmet kaydını kapat
        db.prepare(`
            UPDATE asset_assignments
            SET is_returned = 1, return_date = ?, condition_at_return = ?, notes = ?
            WHERE id = ?
        `).run(retDate, condition_at_return, notes || assignment.notes, assignmentId);

        // Demirbaş stok miktarını arttır ve durumunu 'stokta' yap
        db.prepare(`
            UPDATE assets 
            SET available_quantity = available_quantity + 1,
                status = 'stokta'
            WHERE id = ?
        `).run(assignment.asset_id);

        db.exec('COMMIT');
        res.redirect('/varliklar/demirbas');
    } catch (error) {
        db.exec('ROLLBACK');
        console.error('Zimmet iade alma hatası:', error);
        res.status(400).render('errors/500', {
            title: 'İşlem Başarısız',
            error: error.message || 'Zimmet iade işlemi yapılamadı.'
        });
    }
});

// 5. Demirbaş Durum Değiştirme
router.post('/demirbas/:id/durum', checkPermission('assets:full'), (req, res) => {
    const assetId = parseInt(req.params.id);
    const { status } = req.body;

    if (!['stokta', 'zimmetli', 'arizali', 'hurda'].includes(status)) {
        return res.status(400).send('Geçersiz durum değeri.');
    }

    try {
        db.prepare('UPDATE assets SET status = ? WHERE id = ?').run(status, assetId);
        res.redirect('/varliklar/demirbas');
    } catch (error) {
        console.error('Demirbaş durumu güncellenirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Demirbaş durumu güncellenemedi.'
        });
    }
});

module.exports = router;
