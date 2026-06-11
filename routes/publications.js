const express = require('express');
const router = express.Router();
const { db } = require('../config/database');
const { requireAuth } = require('../middleware/auth');
const { checkPermission } = require('../middleware/rbac');
const { formatDate, formatMoney } = require('../utils/helpers');

// Tüm yayın/abonelik işlemleri için kimlik doğrulama zorunlu
router.use(requireAuth);

// 1. Yayın Kataloğu ve Abonelikleri Listeleme
router.get('/', checkPermission('publications:full'), (req, res) => {
    try {
        // Yayınlar
        const publications = db.prepare('SELECT * FROM publications WHERE is_active = 1 ORDER BY id DESC').all();

        // Abonelikler
        const subscriptions = db.prepare(`
            SELECT s.*, c.name as contact_name, c.phone as contact_phone, p.title as publication_title
            FROM subscriptions s
            INNER JOIN contacts c ON s.contact_id = c.id
            LEFT JOIN publications p ON s.publication_id = p.id
            ORDER BY s.id DESC
        `).all();

        // Dropdown'lar için cariler ve aktif yayınlar
        const contacts = db.prepare('SELECT id, name FROM contacts WHERE is_active = 1 ORDER BY name ASC').all();
        const activePublications = db.prepare('SELECT id, title, price, currency FROM publications WHERE is_active = 1 ORDER BY title ASC').all();

        res.render('publications/catalog', {
            title: 'Yayın ve Abonelik Yönetimi',
            publications,
            subscriptions,
            contacts,
            activePublications,
            formatDate,
            formatMoney
        });
    } catch (error) {
        console.error('Yayınlar yüklenirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Yayın kataloğu yüklenemedi.'
        });
    }
});

// 2. Yeni Yayın Ekleme
router.post('/', checkPermission('publications:full'), (req, res) => {
    const { title, type, issue_number, isbn, stock_quantity, price, currency, publish_date } = req.body;

    if (!title || !type) {
        return res.status(400).send('Yayın başlığı ve türü zorunludur.');
    }

    try {
        const stock = stock_quantity ? parseInt(stock_quantity) : 0;
        const prc = price ? parseFloat(price) : 0.0;
        const pDate = publish_date || null;

        db.prepare(`
            INSERT INTO publications (
                title, type, issue_number, isbn, stock_quantity, price, currency, publish_date, is_active
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)
        `).run(title, type, issue_number || null, isbn || null, stock, prc, currency || 'TRY', pDate);

        res.redirect('/yayinlar');
    } catch (error) {
        console.error('Yayın eklenirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Yayın oluşturulamadı.'
        });
    }
});

// 3. Yeni Abonelik Başlatma
router.post('/abonelik', checkPermission('publications:full'), (req, res) => {
    const { contact_id, publication_id, subscription_type, start_date, end_date, delivery_address, amount, currency } = req.body;

    if (!contact_id || !start_date) {
        return res.status(400).send('Cari kart seçimi ve başlangıç tarihi zorunludur.');
    }

    try {
        const contactId = parseInt(contact_id);
        const pubId = publication_id ? parseInt(publication_id) : null;
        const amt = amount ? parseFloat(amount) : 0.0;
        const sDate = start_date;
        const eDate = end_date || null;

        db.prepare(`
            INSERT INTO subscriptions (
                contact_id, publication_id, subscription_type, start_date, end_date, delivery_address, amount, currency, status
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'aktif')
        `).run(contactId, pubId, subscription_type || 'dergi', sDate, eDate, delivery_address || '', amt, currency || 'TRY');

        res.redirect('/yayinlar');
    } catch (error) {
        console.error('Abonelik oluşturulurken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Abonelik kaydı oluşturulamadı.'
        });
    }
});

// 4. Abonelik İptali
router.post('/abonelik/:id/iptal', checkPermission('publications:full'), (req, res) => {
    const subId = parseInt(req.params.id);

    try {
        db.prepare('UPDATE subscriptions SET status = \'iptal\' WHERE id = ?').run(subId);
        res.redirect('/yayinlar');
    } catch (error) {
        console.error('Abonelik iptal edilirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Abonelik iptal edilemedi.'
        });
    }
});

// 5. Aktif Abonelik Adresleri Listesini Dışa Aktarma (CSV)
router.get('/adresler/export', checkPermission('publications:full'), (req, res) => {
    try {
        const activeSubs = db.prepare(`
            SELECT c.name as contact_name, c.phone as contact_phone,
                   p.title as publication_title, s.subscription_type,
                   s.start_date, s.end_date, s.delivery_address
            FROM subscriptions s
            INNER JOIN contacts c ON s.contact_id = c.id
            LEFT JOIN publications p ON s.publication_id = p.id
            WHERE s.status = 'aktif'
            ORDER BY c.name ASC
        `).all();

        // CSV yapısını oluştur (UTF-8 BOM ekle)
        let csvContent = '\uFEFF';
        csvContent += 'Abone Adı;Telefon;Yayın;Tür;Başlangıç;Bitiş;Teslimat Adresi\r\n';

        activeSubs.forEach(row => {
            csvContent += `"${row.contact_name}";"${row.contact_phone || ''}";"${row.publication_title || 'Genel Abonelik'}";"${row.subscription_type}";"${row.start_date}";"${row.end_date || ''}";"${(row.delivery_address || '').replace(/"/g, '""')}"\r\n`;
        });

        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename=aktif_abonelik_adres_listesi.csv');
        res.status(200).send(csvContent);
    } catch (error) {
        console.error('Adresler export edilirken hata:', error);
        res.status(500).send('Dosya oluşturulamadı.');
    }
});

// 6. Yayın Silme (Pasife Alma)
router.post('/:id/sil', checkPermission('publications:full'), (req, res) => {
    const pubId = parseInt(req.params.id);

    try {
        db.prepare('UPDATE publications SET is_active = 0 WHERE id = ?').run(pubId);
        res.redirect('/yayinlar');
    } catch (error) {
        console.error('Yayın silinirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Yayın kaydı silinemedi.'
        });
    }
});

module.exports = router;
