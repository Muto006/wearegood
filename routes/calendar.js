const express = require('express');
const router = express.Router();
const { db } = require('../config/database');
const { requireAuth } = require('../middleware/auth');
const { checkPermission } = require('../middleware/rbac');

// Tüm takvim işlemleri için kimlik doğrulama zorunlu
router.use(requireAuth);

// 1. Takvim Sayfasını Görüntüleme
router.get('/', checkPermission('calendar:full'), (req, res) => {
    res.render('calendar/index', {
        title: 'Vakıf Etkinlik Takvimi'
    });
});

// 2. FullCalendar JSON Etkinlik Kaynağı (Tüm Modüllerin Birleştirilmesi)
router.get('/events', checkPermission('calendar:full'), (req, res) => {
    try {
        const events = [];

        // a. Özel Takvim Etkinlikleri (calendar_events)
        const customEvents = db.prepare(`
            SELECT id, title, description, start_date as start, end_date as end, all_day, color
            FROM calendar_events
        `).all();
        customEvents.forEach(e => {
            events.push({
                id: 'custom_' + e.id,
                title: e.title,
                description: e.description || '',
                start: e.start,
                end: e.end || e.start,
                allDay: e.all_day === 1,
                color: e.color || '#6366f1'
            });
        });

        // b. Araç Sigorta Bitiş Tarihleri
        const vehicleInsurances = db.prepare(`
            SELECT id, plate_number, brand, model, insurance_expiry
            FROM vehicles WHERE is_active = 1 AND insurance_expiry IS NOT NULL
        `).all();
        vehicleInsurances.forEach(v => {
            events.push({
                id: 'ins_' + v.id,
                title: `${v.plate_number} Sigorta Bitiş`,
                description: `${v.brand} ${v.model} aracının trafik sigortası son günüdür.`,
                start: v.insurance_expiry,
                allDay: true,
                color: '#ea580c', // Turuncu
                url: '/lojistik/araclar'
            });
        });

        // c. Araç Muayene Tarihleri
        const vehicleInspections = db.prepare(`
            SELECT id, plate_number, brand, model, inspection_date
            FROM vehicles WHERE is_active = 1 AND inspection_date IS NOT NULL
        `).all();
        vehicleInspections.forEach(v => {
            events.push({
                id: 'insp_' + v.id,
                title: `${v.plate_number} Muayene Günü`,
                description: `${v.brand} ${v.model} aracının son muayene geçerlilik tarihidir.`,
                start: v.inspection_date,
                allDay: true,
                color: '#dc2626', // Kırmızı
                url: '/lojistik/araclar'
            });
        });

        // d. Lojman Kontrat Bitiş Günleri
        const lodgingContracts = db.prepare(`
            SELECT id, name, contract_end
            FROM lodgings WHERE is_active = 1 AND contract_end IS NOT NULL
        `).all();
        lodgingContracts.forEach(l => {
            events.push({
                id: 'lodg_' + l.id,
                title: `${l.name} Kontrat Bitiş`,
                description: `${l.name} mülküne ait kira sözleşmesi bu tarihte sona eriyor.`,
                start: l.contract_end,
                allDay: true,
                color: '#f59e0b', // Sarı/Amber
                url: '/lojistik/lojmanlar'
            });
        });

        // e. Tamamlanmamış Görevlerin Teslim Günleri
        const pendingTasks = db.prepare(`
            SELECT t.id, t.title, t.due_date, c.name as employee_name
            FROM tasks t
            LEFT JOIN employees e ON t.assigned_to = e.id
            LEFT JOIN contacts c ON e.contact_id = c.id
            WHERE t.status != 'tamamlandi' AND t.due_date IS NOT NULL
        `).all();
        pendingTasks.forEach(t => {
            events.push({
                id: 'task_' + t.id,
                title: `${t.title} - Son Teslim`,
                description: `Personele atanan görevin son teslim tarihidir. Sorumlu: ${t.employee_name || 'Atanmamış'}`,
                start: t.due_date,
                allDay: true,
                color: '#06b6d4', // Cyan
                url: '/gorevler'
            });
        });

        // f. Aktif Misafirhane Rezervasyonları
        const activeReservations = db.prepare(`
            SELECT res.id, (CASE WHEN res.guest_name IS NOT NULL THEN res.guest_name ELSE c.name END) as guest_name,
                   r.room_number, l.name as lodging_name, res.check_in, res.check_out
            FROM reservations res
            INNER JOIN rooms r ON res.room_id = r.id
            INNER JOIN lodgings l ON r.lodging_id = l.id
            LEFT JOIN contacts c ON res.guest_contact_id = c.id
            WHERE res.status = 'aktif'
        `).all();
        activeReservations.forEach(r => {
            events.push({
                id: 'resv_' + r.id,
                title: `${r.guest_name} - Oda ${r.room_number}`,
                description: `${r.lodging_name} binası Oda ${r.room_number} konaklaması.`,
                start: r.check_in,
                end: r.check_out, // check_out günü hariçtir, FC bunu doğru yorumlar
                allDay: true,
                color: '#10b981', // Yeşil
                url: '/lojistik/misafirhane'
            });
        });

        res.json(events);
    } catch (error) {
        console.error('Takvim etkinlikleri çekilirken hata:', error);
        res.status(500).json({ error: 'Etkinlikler alınamadı.' });
    }
});

// 3. Yeni Özel Etkinlik Ekleme
router.post('/events', checkPermission('calendar:full'), (req, res) => {
    const { title, description, start_date, end_date, color, all_day } = req.body;

    if (!title || !start_date) {
        return res.status(400).send('Etkinlik başlığı ve başlangıç tarihi zorunludur.');
    }

    try {
        const allDay = all_day ? 1 : 0;
        const eDate = end_date || null;
        const creatorId = req.session.user.id;

        db.prepare(`
            INSERT INTO calendar_events (title, description, start_date, end_date, all_day, color, created_by)
            VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(title, description, start_date, eDate, allDay, color || '#6366f1', creatorId);

        res.redirect('/takvim');
    } catch (error) {
        console.error('Özel etkinlik eklenirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Etkinlik kaydedilemedi.'
        });
    }
});

// 4. Özel Etkinlik Silme
router.post('/events/:id/sil', checkPermission('calendar:full'), (req, res) => {
    const eventId = parseInt(req.params.id);

    try {
        db.prepare('DELETE FROM calendar_events WHERE id = ?').run(eventId);
        res.redirect('/takvim');
    } catch (error) {
        console.error('Özel etkinlik silinirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Etkinlik silinemedi.'
        });
    }
});

module.exports = router;
