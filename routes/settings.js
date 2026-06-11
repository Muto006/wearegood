const express = require('express');
const router = express.Router();
const { db } = require('../config/database');
const { requireAuth } = require('../middleware/auth');
const { checkPermission } = require('../middleware/rbac');
const bcrypt = require('bcryptjs');
const fs = require('fs');
const path = require('path');

// Tüm ayarlar işlemleri için kimlik doğrulama zorunlu
router.use(requireAuth);

const backupDir = path.resolve('./data/backups');
if (!fs.existsSync(backupDir)) {
    fs.mkdirSync(backupDir, { recursive: true });
}

// 1. Genel Kurumsal Parametreler ve Sistem Ayarları
router.get('/', checkPermission('settings:manage'), (req, res) => {
    try {
        // Tüm ayarları çek
        const settingsList = db.prepare('SELECT * FROM settings').all();
        const settings = {};
        settingsList.forEach(s => {
            settings[s.key] = s.value;
        });

        // Mevcut yedekleri listele
        const backupFiles = fs.readdirSync(backupDir)
            .filter(file => file.endsWith('.db'))
            .map(file => {
                const filePath = path.join(backupDir, file);
                const stats = fs.statSync(filePath);
                return {
                    name: file,
                    size: (stats.size / (1024 * 1024)).toFixed(2) + ' MB',
                    createdAt: stats.mtime
                };
            })
            .sort((a, b) => b.createdAt - a.createdAt);

        res.render('settings/general', {
            title: 'Sistem Ayarları ve Yedekleme',
            settings,
            backups: backupFiles
        });
    } catch (error) {
        console.error('Ayarlar yüklenirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Sistem ayarları yüklenemedi.'
        });
    }
});

// Ayarları Güncelleme
router.post('/', checkPermission('settings:manage'), (req, res) => {
    const data = req.body; // Key-value çiftleri halinde gelir

    db.exec('BEGIN');
    try {
        const updateStmt = db.prepare(`
            INSERT INTO settings (key, value, category, updated_at)
            VALUES (?, ?, 'genel', CURRENT_TIMESTAMP)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP
        `);

        for (const [key, value] of Object.entries(data)) {
            updateStmt.run(key, value);
        }

        db.exec('COMMIT');
        res.redirect('/ayarlar');
    } catch (error) {
        db.exec('ROLLBACK');
        console.error('Ayarlar güncellenirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Ayarlar güncellenemedi.'
        });
    }
});

// 2. Kullanıcı Listesi ve Yönetimi
router.get('/kullanicilar', checkPermission('user:manage'), (req, res) => {
    try {
        // Kullanıcılar listesi
        const users = db.prepare(`
            SELECT u.*, r.display_name as role_name
            FROM users u
            LEFT JOIN roles r ON u.role_id = r.id
            ORDER BY u.id DESC
        `).all();

        // Roller listesi (Ekleme/Düzenleme dropdown'ı için)
        const roles = db.prepare('SELECT * FROM roles ORDER BY id ASC').all();

        res.render('settings/users', {
            title: 'Kullanıcı Yetkilendirme Paneli',
            users,
            roles
        });
    } catch (error) {
        console.error('Kullanıcılar listelenirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Kullanıcı listesi yüklenemedi.'
        });
    }
});

// Yeni Kullanıcı Ekleme
router.post('/kullanici', checkPermission('user:manage'), (req, res) => {
    const { username, email, password, full_name, role_id } = req.body;

    if (!username || !password || !role_id) {
        return res.status(400).send('Kullanıcı adı, şifre ve rol seçimi zorunludur.');
    }

    try {
        const hashedPassword = bcrypt.hashSync(password, 10);
        const roleId = parseInt(role_id);

        db.prepare(`
            INSERT INTO users (username, email, password_hash, full_name, role_id, is_active)
            VALUES (?, ?, ?, ?, ?, 1)
        `).run(username, email || null, hashedPassword, full_name || null, roleId);

        res.redirect('/ayarlar/kullanicilar');
    } catch (error) {
        console.error('Kullanıcı eklenirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Kullanıcı oluşturulamadı. Kullanıcı adı benzersiz olmalıdır.'
        });
    }
});

// Kullanıcı Rolünü Güncelleme
router.post('/kullanici/:id/rol', checkPermission('user:manage'), (req, res) => {
    const userId = parseInt(req.params.id);
    const { role_id } = req.body;

    if (!role_id) {
        return res.status(400).send('Rol seçimi zorunludur.');
    }

    try {
        db.prepare('UPDATE users SET role_id = ? WHERE id = ?').run(parseInt(role_id), userId);
        res.redirect('/ayarlar/kullanicilar');
    } catch (error) {
        console.error('Kullanıcı rolü güncellenirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Kullanıcı rolü güncellenemedi.'
        });
    }
});

// Kullanıcı Durumu Değiştirme (Aktif/Pasif)
router.post('/kullanici/:id/durum', checkPermission('user:manage'), (req, res) => {
    const userId = parseInt(req.params.id);
    const { is_active } = req.body;

    try {
        db.prepare('UPDATE users SET is_active = ? WHERE id = ?').run(parseInt(is_active), userId);
        res.redirect('/ayarlar/kullanicilar');
    } catch (error) {
        console.error('Kullanıcı durumu güncellenirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Kullanıcı durumu güncellenemedi.'
        });
    }
});

// ==========================================
// 3. YEDEKLEME VE VERİTABANI YÖNETİMİ
// ==========================================

// Yedek Başlatma
router.post('/yedekle', checkPermission('backup:manage'), (req, res) => {
    try {
        const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
        const backupFileName = `iyilikteyiz-yedek-${timestamp}.db`;
        const backupPath = path.join(backupDir, backupFileName);

        // Canlı SQLite veritabanı dosyasını yedek dizinine kopyala
        const dbFile = process.env.DB_PATH || './data/iyilikteyiz.db';
        fs.copyFileSync(dbFile, backupPath);

        res.redirect('/ayarlar');
    } catch (error) {
        console.error('Yedekleme hatası:', error);
        res.status(500).render('errors/500', {
            title: 'Yedekleme Başarısız',
            error: 'Veritabanı yedeği oluşturulamadı.'
        });
    }
});

// Yedek Dosyası İndir
router.get('/yedekler/:filename/indir', checkPermission('backup:manage'), (req, res) => {
    const filename = req.params.filename;
    
    // Güvenlik kontrolü (Path traversal önleme)
    if (filename.includes('..') || filename.includes('/') || filename.includes('\\')) {
        return res.status(403).send('Erişim engellendi.');
    }

    const filePath = path.join(backupDir, filename);

    if (fs.existsSync(filePath)) {
        res.download(filePath);
    } else {
        res.status(404).send('Yedek dosyası bulunamadı.');
    }
});

// Yedek Dosyası Sil
router.post('/yedekler/:filename/sil', checkPermission('backup:manage'), (req, res) => {
    const filename = req.params.filename;
    
    // Güvenlik kontrolü
    if (filename.includes('..') || filename.includes('/') || filename.includes('\\')) {
        return res.status(403).send('Erişim engellendi.');
    }

    const filePath = path.join(backupDir, filename);

    try {
        if (fs.existsSync(filePath)) {
            fs.unlinkSync(filePath);
        }
        res.redirect('/ayarlar');
    } catch (error) {
        console.error('Yedek silinirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Silme Başarısız',
            error: 'Yedek dosyası silinemedi.'
        });
    }
});

module.exports = router;
