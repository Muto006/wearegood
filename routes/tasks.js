const express = require('express');
const router = express.Router();
const { db } = require('../config/database');
const { requireAuth } = require('../middleware/auth');
const { checkPermission } = require('../middleware/rbac');
const { formatDate, formatMoney } = require('../utils/helpers');

// Tüm görev işlemleri için kimlik doğrulama zorunlu
router.use(requireAuth);

// 1. Görevleri Listeleme
router.get('/', checkPermission('tasks:view', 'tasks:full'), (req, res) => {
    try {
        const tasks = db.prepare(`
            SELECT t.*, p.name as project_name, c.name as employee_name, e.position as employee_position,
                   w.currency as wallet_currency, ag.name as wallet_name
            FROM tasks t
            LEFT JOIN projects p ON t.project_id = p.id
            LEFT JOIN employees e ON t.assigned_to = e.id
            LEFT JOIN contacts c ON e.contact_id = c.id
            LEFT JOIN wallets w ON t.expense_wallet_id = w.id
            LEFT JOIN account_groups ag ON w.account_group_id = ag.id
            ORDER BY t.id DESC
        `).all();

        // Dropdown'lar için projeler, personeller ve cüzdanlar
        const projects = db.prepare("SELECT id, name FROM projects WHERE status = 'devam' ORDER BY name ASC").all();
        const employees = db.prepare(`
            SELECT e.id, c.name as employee_name, e.position
            FROM employees e
            INNER JOIN contacts c ON e.contact_id = c.id
            WHERE e.is_active = 1
            ORDER BY c.name ASC
        `).all();
        const wallets = db.prepare(`
            SELECT w.id, w.currency, w.current_balance, ag.name as group_name
            FROM wallets w
            INNER JOIN account_groups ag ON w.account_group_id = ag.id
            WHERE w.is_active = 1
            ORDER BY ag.name ASC, w.currency ASC
        `).all();

        res.render('tasks/list', {
            title: 'Görev ve Saha Yönetimi',
            tasks,
            projects,
            employees,
            wallets,
            formatDate,
            formatMoney
        });
    } catch (error) {
        console.error('Görevler listelenirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Görev listesi yüklenemedi.'
        });
    }
});

// 2. Yeni Görev Tanımlama
router.post('/', checkPermission('tasks:full'), (req, res) => {
    const { project_id, assigned_to, title, description, priority, due_date } = req.body;

    if (!title || !assigned_to) {
        return res.status(400).send('Görev başlığı ve personel seçimi zorunludur.');
    }

    try {
        const projId = project_id ? parseInt(project_id) : null;
        const empId = parseInt(assigned_to);
        const dDate = due_date || null;
        const creatorId = req.session.user.id;

        db.prepare(`
            INSERT INTO tasks (
                project_id, assigned_to, title, description, status, priority, due_date, expense_amount, expense_approved, created_by
            ) VALUES (?, ?, ?, ?, 'yeni', ?, ?, 0.0, 0, ?)
        `).run(projId, empId, title, description, priority || 'normal', dDate, creatorId);

        res.redirect('/gorevler');
    } catch (error) {
        console.error('Görev eklenirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Görev kaydı oluşturulamadı.'
        });
    }
});

// 3. Görev Durumu ve Masraf Güncelleme (Finans Entegrasyonlu)
router.post('/:id/guncelle', checkPermission('tasks:full', 'tasks:settle'), (req, res) => {
    const taskId = parseInt(req.params.id);
    const { status, expense_amount, expense_wallet_id, notes } = req.body;

    if (!status) {
        return res.status(400).send('Görev durumu belirtilmelidir.');
    }

    db.exec('BEGIN');
    try {
        const task = db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId);
        if (!task) {
            throw new Error('Görev bulunamadı.');
        }

        const expAmount = expense_amount ? parseFloat(expense_amount) : 0.0;
        const walletId = expense_wallet_id ? parseInt(expense_wallet_id) : null;
        const userId = req.session.user.id;

        // EĞER Görev kapatılıyorsa (tamamlandı) ve henüz onaylanmamış bir masraf varsa ve cüzdan seçildiyse ödeme yap
        let isApproved = task.expense_approved;
        if (status === 'tamamlandi' && expAmount > 0 && !task.expense_approved && walletId) {
            // Ödeme cüzdanını al
            const wallet = db.prepare('SELECT * FROM wallets WHERE id = ?').get(walletId);
            if (!wallet) {
                throw new Error('Seçilen masraf ödeme cüzdanı bulunamadı.');
            }

            // Bakiye kontrolü
            if (wallet.current_balance < expAmount) {
                throw new Error(`Kasa cüzdanında yetersiz bakiye! Mevcut: ${formatMoney(wallet.current_balance, wallet.currency)}`);
            }

            // Personelin cari kart ID'sini bul
            const emp = db.prepare('SELECT contact_id FROM employees WHERE id = ?').get(task.assigned_to);
            const employeeContactId = emp ? emp.contact_id : null;

            // İşlem türünü bul (Proje Gideri veya Diğer Gider)
            const typeName = task.project_id ? 'Proje Gideri' : 'Diğer Gider';
            let txType = db.prepare("SELECT id FROM transaction_types WHERE name = ? AND direction = 'gider'").get(typeName);
            const txTypeId = txType ? txType.id : null;

            // Cüzdan bakiyesini düş
            db.prepare('UPDATE wallets SET current_balance = current_balance - ? WHERE id = ?').run(expAmount, walletId);

            // Gider işlemini kaydet
            db.prepare(`
                INSERT INTO transactions (
                    wallet_id, direction, amount, transaction_type_id, 
                    contact_id, project_id, description, is_locked, transaction_date, created_by
                ) VALUES (?, 'gider', ?, ?, ?, ?, ?, 1, DATE('now'), ?)
            `).run(
                walletId, expAmount, txTypeId, employeeContactId, task.project_id,
                `Görev Masrafı Ödemesi - Başlık: ${task.title}`,
                userId
            );

            // Eğer projeyle ilişkiliyse, proje harcamalarını güncelle
            if (task.project_id) {
                db.prepare('UPDATE projects SET spent_amount = spent_amount + ? WHERE id = ?').run(expAmount, task.project_id);
            }

            isApproved = 1;
        }

        // Görevi güncelle
        db.prepare(`
            UPDATE tasks SET
                status = ?,
                expense_amount = ?,
                expense_wallet_id = ?,
                expense_approved = ?,
                description = CASE WHEN ? IS NOT NULL THEN ? ELSE description END,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
        `).run(status, expAmount, walletId, isApproved, notes || null, notes || null, taskId);

        db.exec('COMMIT');
        res.redirect('/gorevler');
    } catch (error) {
        db.exec('ROLLBACK');
        console.error('Görev güncellenirken hata:', error);
        res.status(400).render('errors/500', {
            title: 'Güncelleme Başarısız',
            error: error.message || 'Görev kaydı güncellenemedi.'
        });
    }
});

// 4. Görev Silme
router.post('/:id/sil', checkPermission('tasks:full'), (req, res) => {
    const taskId = parseInt(req.params.id);

    try {
        db.prepare('DELETE FROM tasks WHERE id = ?').run(taskId);
        res.redirect('/gorevler');
    } catch (error) {
        console.error('Görev silinirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Görev kaydı silinemedi.'
        });
    }
});

module.exports = router;
