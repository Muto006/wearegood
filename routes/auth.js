const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const { db } = require('../config/database');

// Giriş sayfası
router.get(['/giris', '/auth/login', '/login'], (req, res) => {
    if (req.session && req.session.user) {
        return res.redirect('/');
    }
    res.render('auth/login', {
        title: 'Giriş Yap',
        error: null
    });
});

// Giriş işlemi
router.post(['/giris', '/auth/login', '/login'], (req, res) => {
    const { username, password } = req.body;

    if (!username || !password) {
        return res.render('auth/login', {
            title: 'Giriş Yap',
            error: 'Kullanıcı adı ve şifre gereklidir.',
            username: username || ''
        });
    }

    const user = db.prepare(`
        SELECT u.*, r.name as role, r.display_name as role_display, r.permissions
        FROM users u
        LEFT JOIN roles r ON u.role_id = r.id
        WHERE (u.username = ? OR u.email = ?) AND u.is_active = 1
    `).get(username, username);

    if (!user || !bcrypt.compareSync(password, user.password_hash)) {
        return res.render('auth/login', {
            title: 'Giriş Yap',
            error: 'Kullanıcı adı veya şifre hatalı.',
            username: username || ''
        });
    }

    // Son giriş güncelle
    db.prepare('UPDATE users SET last_login = CURRENT_TIMESTAMP WHERE id = ?').run(user.id);

    // Session oluştur
    req.session.user = {
        id: user.id,
        username: user.username,
        email: user.email,
        fullName: user.full_name,
        role: user.role,
        roleDisplay: user.role_display,
        permissions: JSON.parse(user.permissions || '{}')
    };

    res.redirect('/');
});

// Çıkış işlemi
router.get(['/cikis', '/auth/logout'], (req, res) => {
    req.session.destroy((err) => {
        res.redirect('/giris');
    });
});

module.exports = router;
