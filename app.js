require('dotenv').config();
const express = require('express');
const session = require('express-session');
const path = require('path');
const fs = require('fs');
const { initializeDatabase } = require('./config/database');
const { injectUser } = require('./middleware/auth');
const helpers = require('./utils/helpers');

const app = express();
const PORT = process.env.PORT || 3000;

// Upload dizinini oluştur
const uploadDir = process.env.UPLOAD_PATH || './public/uploads';
if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir, { recursive: true });
}

// Veritabanını başlat
initializeDatabase();
console.log('✅ Veritabanı başarıyla başlatıldı.');

// View engine
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// Middleware
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.urlencoded({ extended: true }));
app.use(express.json());

// Session
app.use(session({
    secret: process.env.SESSION_SECRET || 'iyilikteyiz-default-secret',
    resave: false,
    saveUninitialized: false,
    cookie: {
        secure: false,
        httpOnly: true,
        maxAge: 24 * 60 * 60 * 1000 // 24 saat
    }
}));

// Kullanıcı ve yardımcıları tüm view'lara aktar
app.use(injectUser);
app.use((req, res, next) => {
    res.locals.helpers = helpers;
    next();
});

// Routes
app.use('/', require('./routes/auth'));
app.use('/', require('./routes/dashboard'));
app.use('/finans', require('./routes/finance'));
app.use('/cariler', require('./routes/contacts'));
app.use('/ik', require('./routes/hr'));
app.use('/sosyal', require('./routes/social'));
app.use('/projeler', require('./routes/projects'));
app.use('/burslar', require('./routes/scholarships'));
app.use('/kurban', require('./routes/qurban'));
app.use('/lojistik', require('./routes/logistics'));
app.use('/varliklar', require('./routes/assets'));
app.use('/gorevler', require('./routes/tasks'));
app.use('/takvim', require('./routes/calendar'));
app.use('/yayinlar', require('./routes/publications'));
app.use('/raporlar', require('./routes/reports'));
app.use('/ayarlar', require('./routes/settings'));

// 404 handler
app.use((req, res) => {
    res.status(404).render('errors/404', {
        title: 'Sayfa Bulunamadı'
    });
});

// Error handler
app.use((err, req, res, next) => {
    console.error('Hata:', err);
    res.status(500).render('errors/500', {
        title: 'Sunucu Hatası',
        error: err.message || 'Beklenmeyen bir hata oluştu.'
    });
});

app.listen(PORT, () => {
    console.log(`\n🚀 İyilikteyiz ERP Sistemi başlatıldı!`);
    console.log(`📍 Adres: http://localhost:${PORT}`);
    console.log(`👤 Varsayılan Giriş: admin / 123456\n`);
});
