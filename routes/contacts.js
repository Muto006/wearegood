const express = require('express');
const router = express.Router();
const { db } = require('../config/database');
const { requireAuth } = require('../middleware/auth');
const { checkPermission } = require('../middleware/rbac');
const { formatDate, formatMoney } = require('../utils/helpers');

// Tüm cari işlemleri için kimlik doğrulama zorunlu
router.use(requireAuth);

// ==========================================
// 1. CARİ KARTLARI LİSTELEME
// ==========================================
router.get('/', checkPermission('contacts:read', 'contacts:full'), (req, res) => {
    const { search, role, type } = req.query;

    try {
        let sql = `
            SELECT c.*, GROUP_CONCAT(cr.role) as roles_list
            FROM contacts c
            LEFT JOIN contact_roles cr ON c.id = cr.contact_id
            WHERE c.is_active = 1
        `;
        const params = [];

        if (search) {
            sql += ` AND (c.name LIKE ? OR c.phone LIKE ? OR c.tc_no LIKE ? OR c.city LIKE ?)`;
            const searchPattern = `%${search}%`;
            params.push(searchPattern, searchPattern, searchPattern, searchPattern);
        }

        if (type) {
            sql += ` AND c.type = ?`;
            params.push(type);
        }

        sql += ` GROUP BY c.id`;

        // Eğer rol filtresi varsa, GROUP BY sonrasında HAVING ile veya alt sorguyla filtreleyebiliriz
        if (role) {
            sql = `SELECT * FROM (${sql}) WHERE roles_list LIKE ?`;
            params.push(`%${role}%`);
        } else {
            sql += ` ORDER BY c.name ASC`;
        }

        const contacts = db.prepare(sql).all(params);

        res.render('contacts/list', {
            title: 'Cari Kartları',
            contacts,
            filters: req.query
        });
    } catch (error) {
        console.error('Cariler listelenirken hata oluştu:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Cari kart listesi yüklenemedi.'
        });
    }
});

// Yeni Cari Kart Ekleme
router.post('/', checkPermission('contacts:full'), (req, res) => {
    const { 
        type, name, phone, email, address, city, country, 
        tc_no, passport_no, mother_name, father_name, birth_place, birth_date,
        company_title, authorized_person, tax_office, tax_no, iban,
        is_zakat_eligible, notes, roles 
    } = req.body;

    if (!type || !name) {
        return res.status(400).send('Cari tipi ve ad/unvan zorunludur.');
    }

    db.exec('BEGIN');
    try {
        const zakatEligible = is_zakat_eligible ? 1 : 0;
        const bDate = birth_date || null;

        const stmt = db.prepare(`
            INSERT INTO contacts (
                type, name, phone, email, address, city, country,
                tc_no, passport_no, mother_name, father_name, birth_place, birth_date,
                company_title, authorized_person, tax_office, tax_no, iban,
                is_zakat_eligible, notes, is_active
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
        `);

        const result = stmt.run(
            type, name, phone, email, address, city, country,
            tc_no, passport_no, mother_name, father_name, birth_place, bDate,
            company_title, authorized_person, tax_office, tax_no, iban,
            zakatEligible, notes
        );

        const contactId = result.lastInsertRowid;

        // Rolleri ekle
        if (roles) {
            const rolesArray = Array.isArray(roles) ? roles : [roles];
            const roleStmt = db.prepare('INSERT INTO contact_roles (contact_id, role) VALUES (?, ?)');
            rolesArray.forEach(r => {
                roleStmt.run(contactId, r);
            });
        }

        db.exec('COMMIT');
        res.redirect('/cariler');
    } catch (error) {
        db.exec('ROLLBACK');
        console.error('Cari oluşturulurken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Cari kart oluşturulamadı.'
        });
    }
});

// ==========================================
// 2. CARİ KART DETAY SAYFASI
// ==========================================
router.get('/:id', checkPermission('contacts:read', 'contacts:full'), (req, res) => {
    const contactId = parseInt(req.params.id);

    try {
        const contact = db.prepare(`
            SELECT c.*, GROUP_CONCAT(cr.role) as roles_list
            FROM contacts c
            LEFT JOIN contact_roles cr ON c.id = cr.contact_id
            WHERE c.id = ?
            GROUP BY c.id
        `).get(contactId);

        if (!contact) {
            return res.status(404).render('errors/404', { title: 'Cari Kart Bulunamadı' });
        }

        // Cariyle ilişkili işlem geçmişi
        const transactions = db.prepare(`
            SELECT t.*, w.currency, ag.name as group_name, tt.name as type_name
            FROM transactions t
            INNER JOIN wallets w ON t.wallet_id = w.id
            INNER JOIN account_groups ag ON w.account_group_id = ag.id
            LEFT JOIN transaction_types tt ON t.transaction_type_id = tt.id
            WHERE t.contact_id = ?
            ORDER BY t.transaction_date DESC, t.id DESC
            LIMIT 50
        `).all(contactId);

        // Öğrenci ise burs detayları
        let scholarships = [];
        if (contact.roles_list && contact.roles_list.includes('ogrenci')) {
            scholarships = db.prepare(`
                SELECT s.*, sp.monthly_amount as sponsored_amount, c_sponsor.name as sponsor_name
                FROM scholarships s
                LEFT JOIN sponsorships sp ON s.id = sp.scholarship_id
                LEFT JOIN contacts c_sponsor ON sp.sponsor_contact_id = c_sponsor.id
                WHERE s.student_contact_id = ?
            `).all(contactId);
        }

        // Sponsor ise üstlendiği öğrenciler
        let sponsorships = [];
        if (contact.roles_list && contact.roles_list.includes('bagisci')) {
            sponsorships = db.prepare(`
                SELECT sp.*, c_student.name as student_name
                FROM sponsorships sp
                LEFT JOIN contacts c_student ON sp.beneficiary_contact_id = c_student.id
                WHERE sp.sponsor_contact_id = ?
            `).all(contactId);
        }

        // İhtiyaç sahibi ise yardım talepleri
        let needRequests = [];
        if (contact.roles_list && contact.roles_list.includes('ihtiyac_sahibi')) {
            needRequests = db.prepare(`
                SELECT nr.*, u.full_name as reviewer_name
                FROM need_requests nr
                LEFT JOIN users u ON nr.approved_by = u.id
                WHERE nr.contact_id = ?
                ORDER BY nr.created_at DESC
            `).all(contactId);
        }

        // Rol array'i oluştur
        const currentRoles = contact.roles_list ? contact.roles_list.split(',') : [];

        res.render('contacts/detail', {
            title: contact.name,
            contact,
            currentRoles,
            transactions,
            scholarships,
            sponsorships,
            needRequests,
            formatDate,
            formatMoney
        });
    } catch (error) {
        console.error('Cari detay yüklenirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Cari detay sayfası yüklenemedi.'
        });
    }
});

// ==========================================
// 3. CARİ KART DÜZENLEME
// ==========================================
router.post('/:id/duzenle', checkPermission('contacts:full'), (req, res) => {
    const contactId = parseInt(req.params.id);
    const { 
        type, name, phone, email, address, city, country, 
        tc_no, passport_no, mother_name, father_name, birth_place, birth_date,
        company_title, authorized_person, tax_office, tax_no, iban,
        is_zakat_eligible, notes, roles 
    } = req.body;

    if (!type || !name) {
        return res.status(400).send('Cari tipi ve ad/unvan zorunludur.');
    }

    db.exec('BEGIN');
    try {
        const zakatEligible = is_zakat_eligible ? 1 : 0;
        const bDate = birth_date || null;

        db.prepare(`
            UPDATE contacts SET
                type = ?, name = ?, phone = ?, email = ?, address = ?, city = ?, country = ?,
                tc_no = ?, passport_no = ?, mother_name = ?, father_name = ?, birth_place = ?, birth_date = ?,
                company_title = ?, authorized_person = ?, tax_office = ?, tax_no = ?, iban = ?,
                is_zakat_eligible = ?, notes = ?, updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
        `).run(
            type, name, phone, email, address, city, country,
            tc_no, passport_no, mother_name, father_name, birth_place, bDate,
            company_title, authorized_person, tax_office, tax_no, iban,
            zakatEligible, notes, contactId
        );

        // Rolleri güncelle (Öncekileri sil, yenilerini ekle)
        db.prepare('DELETE FROM contact_roles WHERE contact_id = ?').run(contactId);

        if (roles) {
            const rolesArray = Array.isArray(roles) ? roles : [roles];
            const roleStmt = db.prepare('INSERT INTO contact_roles (contact_id, role) VALUES (?, ?)');
            rolesArray.forEach(r => {
                roleStmt.run(contactId, r);
            });
        }

        db.exec('COMMIT');
        res.redirect(`/cariler/${contactId}`);
    } catch (error) {
        db.exec('ROLLBACK');
        console.error('Cari güncellenirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Cari kart güncellenemedi.'
        });
    }
});

// ==========================================
// 4. CARİ KART SİLME (PASİF HALE GETİRME)
// ==========================================
router.post('/:id/sil', checkPermission('contacts:full'), (req, res) => {
    const contactId = parseInt(req.params.id);

    try {
        // Tamamen silmek yerine is_active=0 yapıyoruz (Mali kayıt bütünlüğü için)
        db.prepare('UPDATE contacts SET is_active = 0 WHERE id = ?').run(contactId);
        res.redirect('/cariler');
    } catch (error) {
        console.error('Cari silinirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Cari kart pasife alınamadı.'
        });
    }
});

module.exports = router;
