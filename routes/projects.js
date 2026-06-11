const express = require('express');
const router = express.Router();
const { db } = require('../config/database');
const { requireAuth } = require('../middleware/auth');
const { checkPermission } = require('../middleware/rbac');
const { formatDate, formatMoney } = require('../utils/helpers');

// Tüm proje işlemleri için kimlik doğrulama zorunlu
router.use(requireAuth);

// 1. Projeleri Listeleme
router.get('/', checkPermission('projects:read', 'projects:full'), (req, res) => {
    try {
        const projects = db.prepare('SELECT * FROM projects ORDER BY id DESC').all();
        
        // İstatistikleri hesapla
        const stats = db.prepare(`
            SELECT 
                COUNT(*) as total_count,
                SUM(CASE WHEN status = 'devam' THEN 1 ELSE 0 END) as active_count,
                SUM(budget) as total_budget,
                SUM(collected_amount) as total_collected,
                SUM(spent_amount) as total_spent
            FROM projects
        `).get();

        res.render('projects/index', {
            title: 'Projeler',
            projects,
            stats: stats || { total_count: 0, active_count: 0, total_budget: 0, total_collected: 0, total_spent: 0 },
            formatDate,
            formatMoney
        });
    } catch (error) {
        console.error('Projeler listelenirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Proje listesi yüklenemedi.'
        });
    }
});

// 2. Kampanyaları Listeleme (is_campaign = 1)
router.get('/kampanyalar', checkPermission('projects:read', 'projects:full'), (req, res) => {
    try {
        const campaigns = db.prepare("SELECT * FROM projects WHERE is_campaign = 1 ORDER BY id DESC").all();
        
        res.render('projects/campaigns', {
            title: 'Bağış Kampanyaları',
            campaigns,
            formatDate,
            formatMoney
        });
    } catch (error) {
        console.error('Kampanyalar listelenirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Kampanya listesi yüklenemedi.'
        });
    }
});

// 3. Proje Detayı
router.get('/:id', checkPermission('projects:read', 'projects:full'), (req, res) => {
    const projectId = parseInt(req.params.id);
    try {
        const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId);
        if (!project) {
            return res.status(404).render('errors/404', { title: 'Proje Bulunamadı' });
        }

        // Projeye ait finansal hareketleri al (Transactions)
        const transactions = db.prepare(`
            SELECT t.*, w.currency as wallet_currency, tt.name as type_name, c.name as contact_name
            FROM transactions t
            LEFT JOIN wallets w ON t.wallet_id = w.id
            LEFT JOIN transaction_types tt ON t.transaction_type_id = tt.id
            LEFT JOIN contacts c ON t.contact_id = c.id
            WHERE t.project_id = ?
            ORDER BY t.transaction_date DESC, t.id DESC
        `).all(projectId);

        res.render('projects/detail', {
            title: project.name,
            project,
            transactions,
            formatDate,
            formatMoney
        });
    } catch (error) {
        console.error('Proje detayı yüklenirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Proje detayları yüklenemedi.'
        });
    }
});

// 4. Yeni Proje / Kampanya Ekleme
router.post('/', checkPermission('projects:full'), (req, res) => {
    const { name, description, budget, currency, is_campaign, campaign_target, start_date, end_date } = req.body;
    
    if (!name) {
        return res.status(400).send('Proje adı zorunludur.');
    }

    try {
        const isCamp = is_campaign ? 1 : 0;
        const pBudget = budget ? parseFloat(budget) : 0.0;
        const cTarget = campaign_target ? parseFloat(campaign_target) : 0.0;
        const sDate = start_date || null;
        const eDate = end_date || null;

        db.prepare(`
            INSERT INTO projects (
                name, description, budget, currency, is_campaign, campaign_target, status, start_date, end_date
            ) VALUES (?, ?, ?, ?, ?, ?, 'devam', ?, ?)
        `).run(name, description, pBudget, currency || 'TRY', isCamp, cTarget, sDate, eDate);

        res.redirect('/projeler');
    } catch (error) {
        console.error('Proje eklenirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Proje oluşturulamadı.'
        });
    }
});

// 5. Proje Düzenleme
router.post('/:id/duzenle', checkPermission('projects:full'), (req, res) => {
    const projectId = parseInt(req.params.id);
    const { name, description, budget, currency, is_campaign, campaign_target, start_date, end_date } = req.body;

    if (!name) {
        return res.status(400).send('Proje adı zorunludur.');
    }

    try {
        const isCamp = is_campaign ? 1 : 0;
        const pBudget = budget ? parseFloat(budget) : 0.0;
        const cTarget = campaign_target ? parseFloat(campaign_target) : 0.0;
        const sDate = start_date || null;
        const eDate = end_date || null;

        db.prepare(`
            UPDATE projects SET
                name = ?, description = ?, budget = ?, currency = ?, is_campaign = ?,
                campaign_target = ?, start_date = ?, end_date = ?, updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
        `).run(name, description, pBudget, currency || 'TRY', isCamp, cTarget, sDate, eDate, projectId);

        res.redirect(`/projeler/${projectId}`);
    } catch (error) {
        console.error('Proje güncellenirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Proje güncellenemedi.'
        });
    }
});

// 6. Proje Durum Güncelleme
router.post('/:id/status', checkPermission('projects:full'), (req, res) => {
    const projectId = parseInt(req.params.id);
    const { status } = req.body;

    if (!['devam', 'tamamlandi', 'askida', 'iptal'].includes(status)) {
        return res.status(400).send('Geçersiz durum değeri.');
    }

    try {
        db.prepare('UPDATE projects SET status = ? WHERE id = ?').run(status, projectId);
        res.redirect(`/projeler/${projectId}`);
    } catch (error) {
        console.error('Proje durumu güncellenirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Proje durumu güncellenemedi.'
        });
    }
});

module.exports = router;
