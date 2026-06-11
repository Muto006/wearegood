// Oturum doğrulama middleware
function requireAuth(req, res, next) {
    if (req.session && req.session.user) {
        return next();
    }
    if (req.xhr || req.headers.accept?.indexOf('json') > -1) {
        return res.status(401).json({ error: 'Oturum süresi doldu. Lütfen tekrar giriş yapın.' });
    }
    return res.redirect('/giris');
}

// Kullanıcı bilgilerini view'lara aktar
function injectUser(req, res, next) {
    res.locals.currentUser = req.session?.user || null;
    res.locals.currentPath = req.path;
    next();
}

module.exports = { requireAuth, injectUser };
