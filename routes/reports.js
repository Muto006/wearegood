const express = require('express');
const router = express.Router();
const { db } = require('../config/database');
const { requireAuth } = require('../middleware/auth');
const { checkPermission } = require('../middleware/rbac');
const { formatDate, formatMoney } = require('../utils/helpers');
const ExcelJS = require('exceljs');

// Tüm rapor işlemleri için kimlik doğrulama zorunlu
router.use(requireAuth);

// Helper function to build dynamic SQL queries for reports
function buildReportQuery(filters) {
    let sql = `
        SELECT t.*, w.currency as wallet_currency, ag.name as wallet_name,
               tt.name as type_name, c.name as contact_name, p.name as project_name
        FROM transactions t
        INNER JOIN wallets w ON t.wallet_id = w.id
        INNER JOIN account_groups ag ON w.account_group_id = ag.id
        LEFT JOIN transaction_types tt ON t.transaction_type_id = tt.id
        LEFT JOIN contacts c ON t.contact_id = c.id
        LEFT JOIN projects p ON t.project_id = p.id
        WHERE 1 = 1
    `;
    const params = [];

    if (filters.start_date) {
        sql += ` AND t.transaction_date >= ?`;
        params.push(filters.start_date);
    }
    if (filters.end_date) {
        sql += ` AND t.transaction_date <= ?`;
        params.push(filters.end_date);
    }
    if (filters.wallet_id) {
        sql += ` AND t.wallet_id = ?`;
        params.push(parseInt(filters.wallet_id));
    }
    if (filters.project_id) {
        sql += ` AND t.project_id = ?`;
        params.push(parseInt(filters.project_id));
    }
    if (filters.direction && filters.direction !== 'tumu') {
        sql += ` AND t.direction = ?`;
        params.push(filters.direction);
    }
    if (filters.department_id) {
        // Personel maaşları/giderleri departmana bağlıdır
        sql += ` AND t.contact_id IN (SELECT contact_id FROM employees WHERE department_id = ?)`;
        params.push(parseInt(filters.department_id));
    }

    sql += ` ORDER BY t.transaction_date DESC, t.id DESC`;
    return { sql, params };
}

// 1. Raporlama Arayüzü (Filtreleme & Sonuçlar)
router.get('/', checkPermission('reports:full'), (req, res) => {
    const filters = {
        start_date: req.query.start_date || '',
        end_date: req.query.end_date || '',
        wallet_id: req.query.wallet_id || '',
        project_id: req.query.project_id || '',
        department_id: req.query.department_id || '',
        direction: req.query.direction || 'tumu'
    };

    try {
        // Filtre dropdown'ları için veriler
        const wallets = db.prepare(`
            SELECT w.id, w.currency, ag.name as group_name
            FROM wallets w
            INNER JOIN account_groups ag ON w.account_group_id = ag.id
            WHERE w.is_active = 1
            ORDER BY ag.name ASC, w.currency ASC
        `).all();

        const projects = db.prepare('SELECT id, name FROM projects ORDER BY name ASC').all();
        const departments = db.prepare('SELECT id, name FROM departments WHERE is_active = 1 ORDER BY name ASC').all();

        // Rapor verilerini sorgula
        const queryObj = buildReportQuery(filters);
        const transactions = db.prepare(queryObj.sql).all(...queryObj.params);

        // Özet İstatistikleri Hesapla
        let totalIncome = 0;
        let totalExpense = 0;

        transactions.forEach(t => {
            // Basitçe para birimlerini TRY kabul edip veya dönüştürmeden toplayalım (görsel özet amaçlı)
            if (t.direction === 'gelir') {
                totalIncome += t.amount;
            } else if (t.direction === 'gider') {
                totalExpense += t.amount;
            }
        });

        res.render('reports/index', {
            title: 'Finansal Analiz ve Raporlar',
            transactions,
            wallets,
            projects,
            departments,
            filters,
            stats: {
                total_income: totalIncome,
                total_expense: totalExpense,
                net_balance: totalIncome - totalExpense
            },
            formatDate,
            formatMoney
        });
    } catch (error) {
        console.error('Rapor yüklenirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Rapor verileri sorgulanamadı.'
        });
    }
});

// 2. Excel Rapor Dışa Aktarım (ExcelJS Entegrasyonu)
router.get('/export/excel', checkPermission('reports:full'), async (req, res) => {
    const filters = {
        start_date: req.query.start_date || '',
        end_date: req.query.end_date || '',
        wallet_id: req.query.wallet_id || '',
        project_id: req.query.project_id || '',
        department_id: req.query.department_id || '',
        direction: req.query.direction || 'tumu'
    };

    try {
        const queryObj = buildReportQuery(filters);
        const transactions = db.prepare(queryObj.sql).all(...queryObj.params);

        // ExcelJS Workbook oluştur
        const workbook = new ExcelJS.Workbook();
        const worksheet = workbook.addWorksheet('Finansal Rapor');

        // Sütun başlıkları
        worksheet.columns = [
            { header: 'Tarih', key: 'date', width: 15 },
            { header: 'Kasa / Banka', key: 'wallet', width: 25 },
            { header: 'İşlem Yönü', key: 'direction', width: 15 },
            { header: 'İşlem Türü', key: 'type', width: 20 },
            { header: 'İlişkili Cari', key: 'contact', width: 25 },
            { header: 'İlişkili Proje', key: 'project', width: 25 },
            { header: 'Tutar', key: 'amount', width: 18 },
            { header: 'Açıklama', key: 'description', width: 35 }
        ];

        // Başlık stil tanımları (Premium stil)
        const headerRow = worksheet.getRow(1);
        headerRow.font = { name: 'Arial', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
        headerRow.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: 'FF1E1B4B' } // Koyu lacivert başlık arka planı
        };
        headerRow.alignment = { vertical: 'middle', horizontal: 'center' };

        // Satırları doldur
        transactions.forEach(t => {
            const row = worksheet.addRow({
                date: formatDate(t.transaction_date),
                wallet: `${t.wallet_name} (${t.wallet_currency})`,
                direction: t.direction === 'gelir' ? 'GELİR' : t.direction === 'gider' ? 'GİDER' : 'VİRMAN',
                type: t.type_name || '-',
                contact: t.contact_name || '-',
                project: t.project_name || '-',
                amount: t.amount,
                description: t.description || ''
            });

            // Tutar sütun formatı
            const amountCell = row.getCell('amount');
            amountCell.value = t.amount;
            amountCell.numFmt = `#,##0.00 "${t.wallet_currency}"`;

            // Yöne göre renk stili
            const directionCell = row.getCell('direction');
            if (t.direction === 'gelir') {
                directionCell.font = { color: { argb: 'FF10B981' }, bold: true }; // Yeşil
                amountCell.font = { color: { argb: 'FF10B981' }, bold: true };
            } else if (t.direction === 'gider') {
                directionCell.font = { color: { argb: 'FFEF4444' }, bold: true }; // Kırmızı
                amountCell.font = { color: { argb: 'FFEF4444' }, bold: true };
            }
        });

        // Toplam hücresi ekle
        const totalRow = worksheet.addRow({});
        totalRow.getCell('description').value = 'TOPLAM HAREKET';
        totalRow.getCell('description').font = { bold: true };
        totalRow.getCell('amount').value = {
            formula: `SUM(G2:G${transactions.length + 1})`
        };
        totalRow.getCell('amount').font = { bold: true };
        totalRow.getCell('amount').numFmt = '#,##0.00';

        // Border ve hizalama ayarları
        worksheet.eachRow((row, rowNumber) => {
            row.eachCell(cell => {
                cell.border = {
                    top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
                    bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
                    left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
                    right: { style: 'thin', color: { argb: 'FFE2E8F0' } }
                };
            });
        });

        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', 'attachment; filename=Iyilikteyiz_Finansal_Rapor.xlsx');
        
        await workbook.xlsx.write(res);
        res.end();
    } catch (error) {
        console.error('Excel dışa aktarılırken hata:', error);
        res.status(500).send('Rapor dosyası oluşturulamadı.');
    }
});

module.exports = router;
