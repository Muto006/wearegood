// Rol bazlı erişim kontrolü
function checkPermission(...requiredPermissions) {
    return (req, res, next) => {
        if (!req.session || !req.session.user) {
            return res.redirect('/giris');
        }
        const userPermissions = req.session.user.permissions || {};
        // Admin her şeye erişebilir
        if (req.session.user.role === 'admin') {
            return next();
        }
        const hasPermission = requiredPermissions.some(perm => {
            if (userPermissions[perm]) return true;
            // Check for module-level 'full' permission
            const module = perm.split(':')[0];
            if (userPermissions[`${module}:full`]) return true;
            return false;
        });
        if (hasPermission) {
            return next();
        }
        return res.status(403).render('errors/403', {
            title: 'Yetkisiz Erişim',
            message: 'Bu sayfaya erişim yetkiniz bulunmamaktadır.'
        });
    };
}

module.exports = { checkPermission };
