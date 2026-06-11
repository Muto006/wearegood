const express = require('express');
const router = express.Router();
const { db } = require('../config/database');
const { requireAuth } = require('../middleware/auth');
const { checkPermission } = require('../middleware/rbac');
const { formatDate, formatMoney } = require('../utils/helpers');

// Tüm lojistik işlemleri için kimlik doğrulama zorunlu
router.use(requireAuth);

// ==========================================
// 1. ARAÇLAR FİLOSU
// ==========================================

// Araçları Listeleme
router.get('/araclar', checkPermission('logistics:read', 'logistics:full'), (req, res) => {
    try {
        const vehicles = db.prepare(`
            SELECT v.*, c.name as employee_name, e.position as employee_position
            FROM vehicles v
            LEFT JOIN employees e ON v.assigned_to = e.id
            LEFT JOIN contacts c ON e.contact_id = c.id
            ORDER BY v.id DESC
        `).all();

        // Atanabilecek personeller
        const employees = db.prepare(`
            SELECT e.id, c.name as employee_name, e.position
            FROM employees e
            INNER JOIN contacts c ON e.contact_id = c.id
            WHERE e.is_active = 1
            ORDER BY c.name ASC
        `).all();

        res.render('logistics/vehicles', {
            title: 'Araç Filosu Yönetimi',
            vehicles,
            employees,
            formatDate
        });
    } catch (error) {
        console.error('Araçlar listelenirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Araç listesi yüklenemedi.'
        });
    }
});

// Yeni Araç Ekleme
router.post('/araclar', checkPermission('logistics:full'), (req, res) => {
    const { plate_number, brand, model, year, color, insurance_expiry, inspection_date, total_km, fuel_type, assigned_to, notes } = req.body;

    if (!plate_number) {
        return res.status(400).send('Plaka numarası zorunludur.');
    }

    try {
        const vYear = year ? parseInt(year) : null;
        const vKm = total_km ? parseInt(total_km) : 0;
        const vAssign = assigned_to ? parseInt(assigned_to) : null;
        const insExp = insurance_expiry || null;
        const inspDate = inspection_date || null;

        db.prepare(`
            INSERT INTO vehicles (
                plate_number, brand, model, year, color, insurance_expiry, inspection_date, total_km, fuel_type, assigned_to, is_active, notes
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
        `).run(plate_number, brand, model, vYear, color, insExp, inspDate, vKm, fuel_type, vAssign, notes);

        res.redirect('/lojistik/araclar');
    } catch (error) {
        console.error('Araç eklenirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Araç kaydı oluşturulamadı.'
        });
    }
});

// Araç Güncelleme
router.post('/araclar/:id/guncelle', checkPermission('logistics:full'), (req, res) => {
    const vehicleId = parseInt(req.params.id);
    const { brand, model, year, color, insurance_expiry, inspection_date, total_km, fuel_type, assigned_to, notes } = req.body;

    try {
        const vYear = year ? parseInt(year) : null;
        const vKm = total_km ? parseInt(total_km) : 0;
        const vAssign = assigned_to ? parseInt(assigned_to) : null;
        const insExp = insurance_expiry || null;
        const inspDate = inspection_date || null;

        db.prepare(`
            UPDATE vehicles SET
                brand = ?, model = ?, year = ?, color = ?, insurance_expiry = ?,
                inspection_date = ?, total_km = ?, fuel_type = ?, assigned_to = ?, notes = ?, updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
        `).run(brand, model, vYear, color, insExp, inspDate, vKm, fuel_type, vAssign, notes, vehicleId);

        res.redirect('/lojistik/araclar');
    } catch (error) {
        console.error('Araç güncellenirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Araç bilgileri güncellenemedi.'
        });
    }
});

// Araç Silme / Pasifleştirme
router.post('/araclar/:id/sil', checkPermission('logistics:full'), (req, res) => {
    const vehicleId = parseInt(req.params.id);
    try {
        db.prepare('UPDATE vehicles SET is_active = 0 WHERE id = ?').run(vehicleId);
        res.redirect('/lojistik/araclar');
    } catch (error) {
        console.error('Araç silinirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Araç kaydı silinemedi.'
        });
    }
});

// ==========================================
// 2. LOJMANLAR & GAYRİMENKULLER
// ==========================================

// Lojmanları Listeleme
router.get('/lojmanlar', checkPermission('logistics:read', 'logistics:full'), (req, res) => {
    try {
        const lodgings = db.prepare(`
            SELECT l.*, c.name as owner_name
            FROM lodgings l
            LEFT JOIN contacts c ON l.owner_contact_id = c.id
            WHERE l.is_active = 1
            ORDER BY l.id DESC
        `).all();

        // Mülk sahipleri için cariler
        const contacts = db.prepare('SELECT id, name FROM contacts WHERE is_active = 1 ORDER BY name ASC').all();

        res.render('logistics/lodgings', {
            title: 'Gayrimenkul ve Lojman Takibi',
            lodgings,
            contacts,
            formatDate,
            formatMoney
        });
    } catch (error) {
        console.error('Lojmanlar listelenirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Lojman listesi yüklenemedi.'
        });
    }
});

// Yeni Lojman Ekleme
router.post('/lojmanlar', checkPermission('logistics:full'), (req, res) => {
    const { name, type, address, monthly_rent, rent_currency, contract_start, contract_end, owner_contact_id, room_count, notes } = req.body;

    if (!name) {
        return res.status(400).send('Mülk adı zorunludur.');
    }

    try {
        const rent = monthly_rent ? parseFloat(monthly_rent) : 0.0;
        const ownerId = owner_contact_id ? parseInt(owner_contact_id) : null;
        const rooms = room_count ? parseInt(room_count) : 0;
        const cStart = contract_start || null;
        const cEnd = contract_end || null;

        db.prepare(`
            INSERT INTO lodgings (
                name, type, address, monthly_rent, rent_currency, contract_start, contract_end, owner_contact_id, room_count, is_active, notes
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
        `).run(name, type || 'lojman', address, rent, rent_currency || 'TRY', cStart, cEnd, ownerId, rooms, notes);

        res.redirect('/lojistik/lojmanlar');
    } catch (error) {
        console.error('Lojman eklenirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Lojman kaydı oluşturulamadı.'
        });
    }
});

// Lojman Düzenleme
router.post('/lojmanlar/:id/duzenle', checkPermission('logistics:full'), (req, res) => {
    const lodgingId = parseInt(req.params.id);
    const { name, type, address, monthly_rent, rent_currency, contract_start, contract_end, owner_contact_id, room_count, notes } = req.body;

    try {
        const rent = monthly_rent ? parseFloat(monthly_rent) : 0.0;
        const ownerId = owner_contact_id ? parseInt(owner_contact_id) : null;
        const rooms = room_count ? parseInt(room_count) : 0;
        const cStart = contract_start || null;
        const cEnd = contract_end || null;

        db.prepare(`
            UPDATE lodgings SET
                name = ?, type = ?, address = ?, monthly_rent = ?, rent_currency = ?,
                contract_start = ?, contract_end = ?, owner_contact_id = ?, room_count = ?, notes = ?, updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
        `).run(name, type || 'lojman', address, rent, rent_currency || 'TRY', cStart, cEnd, ownerId, rooms, notes, lodgingId);

        res.redirect('/lojistik/lojmanlar');
    } catch (error) {
        console.error('Lojman güncellenirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Lojman bilgileri güncellenemedi.'
        });
    }
});

// Lojman Silme
router.post('/lojmanlar/:id/sil', checkPermission('logistics:full'), (req, res) => {
    const lodgingId = parseInt(req.params.id);
    try {
        db.prepare('UPDATE lodgings SET is_active = 0 WHERE id = ?').run(lodgingId);
        res.redirect('/lojistik/lojmanlar');
    } catch (error) {
        console.error('Lojman silinirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Lojman kaydı silinemedi.'
        });
    }
});

// ==========================================
// 3. MİSAFİRHANE & ODA REZERVASYONU
// ==========================================

// Misafirhane ve Rezervasyon Paneli
router.get('/misafirhane', checkPermission('logistics:read', 'logistics:full'), (req, res) => {
    try {
        // Tüm misafirhane binaları
        const lodgingBuildings = db.prepare("SELECT * FROM lodgings WHERE type = 'misafirhane' AND is_active = 1").all();

        // Tüm odalar
        const rooms = db.prepare(`
            SELECT r.*, l.name as lodging_name
            FROM rooms r
            INNER JOIN lodgings l ON r.lodging_id = l.id
            WHERE r.is_active = 1 AND l.is_active = 1
            ORDER BY l.name ASC, r.room_number ASC
        `).all();

        // Aktif ve geçmiş rezervasyonlar
        const reservations = db.prepare(`
            SELECT res.*, r.room_number, l.name as lodging_name, c.name as guest_contact_name
            FROM reservations res
            INNER JOIN rooms r ON res.room_id = r.id
            INNER JOIN lodgings l ON r.lodging_id = l.id
            LEFT JOIN contacts c ON res.guest_contact_id = c.id
            ORDER BY res.id DESC
        `).all();

        // Dropdown için misafir olabilecek cariler
        const guests = db.prepare('SELECT id, name FROM contacts WHERE is_active = 1 ORDER BY name ASC').all();

        res.render('logistics/guestrooms', {
            title: 'Misafirhane & Oda Rezervasyonları',
            lodgings: lodgingBuildings,
            rooms,
            reservations,
            guests,
            formatDate
        });
    } catch (error) {
        console.error('Misafirhane verileri yüklenirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Misafirhane paneli yüklenemedi.'
        });
    }
});

// Yeni Oda Ekleme
router.post('/misafirhane/oda', checkPermission('logistics:full'), (req, res) => {
    const { lodging_id, room_number, bed_capacity, has_bathroom, has_ac, notes } = req.body;

    if (!lodging_id || !room_number) {
        return res.status(400).send('Misafirhane binası ve oda numarası seçimi zorunludur.');
    }

    try {
        const lodgId = parseInt(lodging_id);
        const capacity = bed_capacity ? parseInt(bed_capacity) : 1;
        const bath = has_bathroom ? 1 : 0;
        const ac = has_ac ? 1 : 0;

        db.prepare(`
            INSERT INTO rooms (
                lodging_id, room_number, bed_capacity, has_bathroom, has_ac, is_active, notes
            ) VALUES (?, ?, ?, ?, ?, 1, ?)
        `).run(lodgId, room_number, capacity, bath, ac, notes);

        res.redirect('/lojistik/misafirhane');
    } catch (error) {
        console.error('Oda eklenirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Oda kaydı oluşturulamadı.'
        });
    }
});

// Oda Rezervasyonu Ekleme (Çakışma Kontrollü)
router.post('/misafirhane/rezervasyon', checkPermission('logistics:full'), (req, res) => {
    const { room_id, guest_contact_id, guest_name, check_in, check_out, purpose } = req.body;

    if (!room_id || !check_in || !check_out) {
        return res.status(400).render('errors/500', {
            title: 'Hata',
            error: 'Oda seçimi, giriş ve çıkış tarihleri zorunludur.'
        });
    }

    const roomId = parseInt(room_id);
    const guestId = guest_contact_id ? parseInt(guest_contact_id) : null;
    const creatorId = req.session.user.id;

    db.exec('BEGIN');
    try {
        // ÇAKIŞMA KONTROLÜ
        const overlap = db.prepare(`
            SELECT id FROM reservations 
            WHERE room_id = ? AND status = 'aktif'
            AND NOT (check_out <= ? OR check_in >= ?)
        `).get(roomId, check_in, check_out);

        if (overlap) {
            throw new Error('Oda belirtilen tarihlerde zaten başka bir misafir adına rezerve edilmiştir!');
        }

        db.prepare(`
            INSERT INTO reservations (
                room_id, guest_contact_id, guest_name, check_in, check_out, purpose, status, created_by
            ) VALUES (?, ?, ?, ?, ?, ?, 'aktif', ?)
        `).run(roomId, guestId, guest_name || null, check_in, check_out, purpose, creatorId);

        db.exec('COMMIT');
        res.redirect('/lojistik/misafirhane');
    } catch (error) {
        db.exec('ROLLBACK');
        console.error('Rezervasyon yapılırken hata:', error);
        res.status(400).render('errors/500', {
            title: 'Rezervasyon Hatası',
            error: error.message || 'Rezervasyon kaydı oluşturulamadı.'
        });
    }
});

// Rezervasyon İptal Etme / Sonlandırma
router.post('/misafirhane/rezervasyon/:id/iptal', checkPermission('logistics:full'), (req, res) => {
    const resId = parseInt(req.params.id);
    const { status } = req.body; // 'tamamlandi' veya 'iptal'

    if (!['tamamlandi', 'iptal'].includes(status)) {
        return res.status(400).send('Geçersiz durum değeri.');
    }

    try {
        db.prepare('UPDATE reservations SET status = ? WHERE id = ?').run(status, resId);
        res.redirect('/lojistik/misafirhane');
    } catch (error) {
        console.error('Rezervasyon güncellenirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Rezervasyon durumu güncellenemedi.'
        });
    }
});
// Oda Silme (Pasifleştirme)
router.post('/misafirhane/oda/:id/sil', checkPermission('logistics:full'), (req, res) => {
    const roomId = parseInt(req.params.id);
    try {
        db.prepare('UPDATE rooms SET is_active = 0 WHERE id = ?').run(roomId);
        res.redirect('/lojistik/misafirhane');
    } catch (error) {
        console.error('Oda silinirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Oda silinemedi.'
        });
    }
});

// Rezervasyon Kalıcı Silme
router.post('/misafirhane/rezervasyon/:id/sil', checkPermission('logistics:full'), (req, res) => {
    const resId = parseInt(req.params.id);
    try {
        db.prepare('DELETE FROM reservations WHERE id = ?').run(resId);
        res.redirect('/lojistik/misafirhane');
    } catch (error) {
        console.error('Rezervasyon silinirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Rezervasyon kaydı silinemedi.'
        });
    }
});

module.exports = router;
