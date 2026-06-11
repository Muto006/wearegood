const express = require('express');
const router = express.Router();
const { db } = require('../config/database');
const { requireAuth } = require('../middleware/auth');
const { formatMoney, formatDate, daysDiff } = require('../utils/helpers');

router.get('/', requireAuth, (req, res) => {
    // KPI Verileri
    const activeProjects = db.prepare("SELECT COUNT(*) as count FROM projects WHERE status = 'devam'").get().count;
    const salariedStaff = db.prepare("SELECT COUNT(*) as count FROM employees WHERE is_active = 1 AND monthly_salary > 0").get().count;
    const pendingAid = db.prepare("SELECT COUNT(DISTINCT contact_id) as count FROM need_requests WHERE status = 'bekliyor'").get().count;

    // Tüm cüzdan bakiyeleri
    const accounts = db.prepare(`
        SELECT currency, SUM(current_balance) as balance
        FROM wallets WHERE is_active = 1
        GROUP BY currency
    `).all();

    // Proje bütçe verileri (grafikler için)
    const projects = db.prepare(`
        SELECT name, budget, spent_amount as spent, 'aktif' as status
        FROM projects WHERE status = 'devam'
        ORDER BY budget DESC LIMIT 10
    `).all();

    // Kampanya ilerlemeleri
    const campaigns = db.prepare(`
        SELECT name, campaign_target as targetAmount, collected_amount as collectedAmount, currency
        FROM projects WHERE is_campaign = 1 AND status = 'devam'
    `).all();

    // Akıllı Alarmlar
    const alarms = [];

    // Sigorta/muayene tarihi yaklaşan araçlar (30 gün)
    const expiringVehicles = db.prepare(`
        SELECT plate_number, brand, model, insurance_expiry, inspection_date
        FROM vehicles WHERE is_active = 1
        AND (julianday(insurance_expiry) - julianday('now') BETWEEN 0 AND 30
            OR julianday(inspection_date) - julianday('now') BETWEEN 0 AND 30)
    `).all();
    expiringVehicles.forEach(v => {
        const insuranceDays = daysDiff(v.insurance_expiry);
        const inspectionDays = daysDiff(v.inspection_date);
        if (insuranceDays !== null && insuranceDays >= 0 && insuranceDays <= 30) {
            alarms.push({
                type: 'warning', icon: 'bi-shield-exclamation',
                title: `${v.plate_number} Sigorta Bitiyor`,
                detail: `${v.brand} ${v.model} - ${insuranceDays} gün kaldı (${formatDate(v.insurance_expiry)})`
            });
        }
        if (inspectionDays !== null && inspectionDays >= 0 && inspectionDays <= 30) {
            alarms.push({
                type: 'danger', icon: 'bi-tools',
                title: `${v.plate_number} Muayene Yaklaşıyor`,
                detail: `${v.brand} ${v.model} - ${inspectionDays} gün kaldı (${formatDate(v.inspection_date)})`
            });
        }
    });

    // Teslim tarihi yaklaşan projeler (30 gün)
    const nearingProjects = db.prepare(`
        SELECT name, end_date FROM projects
        WHERE status = 'devam'
        AND julianday(end_date) - julianday('now') BETWEEN 0 AND 30
    `).all();
    nearingProjects.forEach(p => {
        const days = daysDiff(p.end_date);
        alarms.push({
            type: 'info', icon: 'bi-folder-check',
            title: 'Proje Teslimi Yaklaşıyor',
            detail: `${p.name} - ${days} gün kaldı (${formatDate(p.end_date)})`
        });
    });

    // Sözleşmesi biten personel (14 gün)
    const expiringContracts = db.prepare(`
        SELECT e.position, c.name as employee_name, e.contract_end_date
        FROM employees e
        LEFT JOIN contacts c ON e.contact_id = c.id
        WHERE e.is_active = 1
        AND julianday(e.contract_end_date) - julianday('now') BETWEEN 0 AND 14
    `).all();
    expiringContracts.forEach(e => {
        const days = daysDiff(e.contract_end_date);
        alarms.push({
            type: 'warning', icon: 'bi-person-badge',
            title: 'Sözleşme Bitiyor',
            detail: `${e.employee_name} (${e.position}) - ${days} gün kaldı`
        });
    });

    // Geciken sponsorluk ödemeleri (aktif sponsorluklar, son 30 günde gelir hareketi girmemiş olanlar)
    const overdueSponsorships = db.prepare(`
        SELECT sp.*, c_s.name as sponsor_name, c_b.name as beneficiary_name,
               (SELECT MAX(transaction_date) FROM transactions t 
                WHERE t.contact_id = sp.sponsor_contact_id AND t.direction = 'gelir') as last_pay_date
        FROM sponsorships sp
        INNER JOIN contacts c_s ON sp.sponsor_contact_id = c_s.id
        LEFT JOIN contacts c_b ON sp.beneficiary_contact_id = c_b.id
        WHERE sp.status = 'aktif'
    `).all();

    overdueSponsorships.forEach(s => {
        let isOverdue = false;
        let detailStr = '';
        if (!s.last_pay_date) {
            isOverdue = true;
            detailStr = 'Hiç ödeme alınmadı!';
        } else {
            const lastPay = new Date(s.last_pay_date);
            const today = new Date();
            const diffDays = Math.ceil((today - lastPay) / (1000 * 60 * 60 * 24));
            if (diffDays > 30) {
                isOverdue = true;
                detailStr = `Son ödemeden bu yana ${diffDays} gün geçti (Son ödeme: ${formatDate(s.last_pay_date)})`;
            }
        }

        if (isOverdue) {
            alarms.push({
                type: 'warning',
                icon: 'bi-hourglass-split',
                title: `Sponsor Ödemesi Gecikti: ${s.sponsor_name}`,
                detail: `Desteklenen: ${s.beneficiary_name || 'Proje/Kampanya'} - Taahhüt: ${formatMoney(s.monthly_amount, s.currency)} / ay. ${detailStr}`
            });
        }
    });

    // Son işlemler
    const recentTransactions = db.prepare(`
        SELECT t.*, t.transaction_date as date, w.currency, c.name as contactName, tt.name as type_name
        FROM transactions t
        LEFT JOIN wallets w ON t.wallet_id = w.id
        LEFT JOIN contacts c ON t.contact_id = c.id
        LEFT JOIN transaction_types tt ON t.transaction_type_id = tt.id
        ORDER BY t.created_at DESC LIMIT 5
    `).all();

    res.render('dashboard/index', {
        title: 'Gösterge Paneli',
        activeProjects, salariedStaff, pendingAid,
        accounts, projects, campaigns,
        alarms, recentTransactions,
        formatMoney, formatDate
    });
});

module.exports = router;
