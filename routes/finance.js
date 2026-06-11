const express = require('express');
const router = express.Router();
const { db } = require('../config/database');
const { requireAuth } = require('../middleware/auth');
const { checkPermission } = require('../middleware/rbac');
const { formatMoney, formatDate } = require('../utils/helpers');

// Tüm finans rotaları için kimlik doğrulama zorunlu
router.use(requireAuth);

// ==========================================
// 1. HESAP GRUPLARI (KASALAR) LİSTESİ
// ==========================================
router.get('/hesaplar', checkPermission('finance:full'), (req, res) => {
    try {
        // Tüm hesap gruplarını çek
        const accountGroups = db.prepare(`
            SELECT ag.*, c.name as trustee_name 
            FROM account_groups ag 
            LEFT JOIN contacts c ON ag.trustee_contact_id = c.id 
            ORDER BY ag.id DESC
        `).all();

        // Her hesap grubunun cüzdanlarını çek
        accountGroups.forEach(group => {
            group.wallets = db.prepare(`
                SELECT * FROM wallets 
                WHERE account_group_id = ? AND is_active = 1
            `).all(group.id);
        });

        // Cari kart listesi (Mütevelliler için)
        const contacts = db.prepare(`
            SELECT c.id, c.name 
            FROM contacts c
            LEFT JOIN contact_roles cr ON c.id = cr.contact_id
            WHERE c.is_active = 1 AND cr.role = 'mutevelli'
            UNION
            SELECT id, name FROM contacts WHERE is_active = 1
            ORDER BY name ASC
        `).all();

        res.render('finance/account-groups', {
            title: 'Hesap Grupları (Kasalar)',
            accountGroups,
            contacts,
            formatMoney
        });
    } catch (error) {
        console.error('Hesap grupları yüklenirken hata oluştu:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Hesap grupları listesi yüklenemedi.'
        });
    }
});

// Yeni Hesap Grubu Ekleme
router.post('/hesaplar', checkPermission('finance:full'), (req, res) => {
    const { name, group_type, fund_type, trustee_contact_id, description } = req.body;

    if (!name || !group_type || !fund_type) {
        return res.status(400).send('Eksik alanlar var.');
    }

    db.exec('BEGIN');
    try {
        const trusteeId = trustee_contact_id ? parseInt(trustee_contact_id) : null;
        
        const stmt = db.prepare(`
            INSERT INTO account_groups (name, group_type, fund_type, trustee_contact_id, description)
            VALUES (?, ?, ?, ?, ?)
        `);
        const result = stmt.run(name, group_type, fund_type, trusteeId, description);
        const newGroupId = result.lastInsertRowid;

        // Her yeni kasa grubu için otomatik olarak varsayılan TRY cüzdanı oluştur
        const walletStmt = db.prepare(`
            INSERT INTO wallets (account_group_id, currency, opening_balance, current_balance)
            VALUES (?, 'TRY', 0.0, 0.0)
        `);
        walletStmt.run(newGroupId);

        db.exec('COMMIT');
        res.redirect('/finans/hesaplar');
    } catch (error) {
        db.exec('ROLLBACK');
        console.error('Hesap grubu oluşturulurken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Hesap grubu oluşturulamadı.'
        });
    }
});

// Hesap Grubu Detayı (Cüzdanlar ve İşlemler)
router.get('/hesaplar/:id', checkPermission('finance:full'), (req, res) => {
    const groupId = req.params.id;

    try {
        const group = db.prepare(`
            SELECT ag.*, c.name as trustee_name 
            FROM account_groups ag 
            LEFT JOIN contacts c ON ag.trustee_contact_id = c.id 
            WHERE ag.id = ?
        `).get(groupId);

        if (!group) {
            return res.status(404).render('errors/404', { title: 'Hesap Grubu Bulunamadı' });
        }

        // Cüzdanlar
        const wallets = db.prepare(`
            SELECT * FROM wallets 
            WHERE account_group_id = ? AND is_active = 1
        `).all(groupId);

        // Son 100 İşlem
        const transactions = db.prepare(`
            SELECT t.*, w.currency, c.name as contact_name, p.name as project_name, tt.name as type_name, u.full_name as user_name
            FROM transactions t
            INNER JOIN wallets w ON t.wallet_id = w.id
            LEFT JOIN contacts c ON t.contact_id = c.id
            LEFT JOIN projects p ON t.project_id = p.id
            LEFT JOIN transaction_types tt ON t.transaction_type_id = tt.id
            LEFT JOIN users u ON t.created_by = u.id
            WHERE w.account_group_id = ?
            ORDER BY t.transaction_date DESC, t.id DESC
            LIMIT 100
        `).all(groupId);

        // Formlar için yardımcı veriler
        const activeProjects = db.prepare("SELECT id, name FROM projects WHERE status = 'devam' ORDER BY name ASC").all();
        const activeContacts = db.prepare("SELECT id, name FROM contacts WHERE is_active = 1 ORDER BY name ASC").all();
        const transactionTypes = db.prepare("SELECT id, name, direction FROM transaction_types WHERE is_active = 1 ORDER BY name ASC").all();
        
        // Virman transferi için tüm aktif cüzdanlar (kendi cüzdanları hariç)
        const otherWallets = db.prepare(`
            SELECT w.id, w.currency, ag.name as group_name 
            FROM wallets w 
            INNER JOIN account_groups ag ON w.account_group_id = ag.id 
            WHERE w.is_active = 1 AND w.account_group_id != ?
        `).all(groupId);

        res.render('finance/account-detail', {
            title: group.name,
            group,
            wallets,
            transactions,
            projects: activeProjects,
            contacts: activeContacts,
            transactionTypes,
            otherWallets,
            formatMoney,
            formatDate
        });
    } catch (error) {
        console.error('Hesap detayı yüklenirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Hesap detayı yüklenemedi.'
        });
    }
});

// Hesap Grubuna Yeni Cüzdan (Döviz) Ekleme
router.post('/hesaplar/:id/cuzdan', checkPermission('finance:full'), (req, res) => {
    const groupId = req.params.id;
    const { currency, opening_balance } = req.body;
    const balance = opening_balance ? parseFloat(opening_balance) : 0.0;

    if (!currency) {
        return res.status(400).send('Döviz türü seçilmelidir.');
    }

    try {
        db.prepare(`
            INSERT INTO wallets (account_group_id, currency, opening_balance, current_balance)
            VALUES (?, ?, ?, ?)
        `).run(groupId, currency, balance, balance);

        res.redirect(`/finans/hesaplar/${groupId}`);
    } catch (error) {
        console.error('Cüzdan eklenirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Aynı para biriminde cüzdan zaten mevcut olabilir.'
        });
    }
});

// ==========================================
// 2. GELİR/GİDER İŞLEMİ KAYDETME
// ==========================================
router.post('/islemler', checkPermission('finance:full'), (req, res) => {
    const { 
        wallet_id, direction, amount, transaction_type_id, 
        contact_id, project_id, description, receipt_no, transaction_date 
    } = req.body;

    if (!wallet_id || !direction || !amount || !transaction_date) {
        return res.status(400).send('Eksik zorunlu alanlar var.');
    }

    const numericAmount = parseFloat(amount);
    const walletId = parseInt(wallet_id);
    const typeId = transaction_type_id ? parseInt(transaction_type_id) : null;
    const contactId = contact_id ? parseInt(contact_id) : null;
    const projectId = project_id ? parseInt(project_id) : null;
    const userId = req.session.user.id;

    db.exec('BEGIN');
    try {
        // Cüzdan kontrolü
        const wallet = db.prepare(`
            SELECT w.*, ag.fund_type 
            FROM wallets w 
            INNER JOIN account_groups ag ON w.account_group_id = ag.id 
            WHERE w.id = ?
        `).get(walletId);
        if (!wallet) {
            throw new Error('Cüzdan bulunamadı.');
        }

        // Fıkhi Denetim (Zekat Uygunluğu)
        if (direction === 'gider' && wallet.fund_type === 'zekat') {
            if (!contactId) {
                throw new Error('Zekat kasasından yapılan giderler için alıcı cari hesap seçilmesi zorunludur.');
            }
            const contact = db.prepare('SELECT is_zakat_eligible FROM contacts WHERE id = ?').get(contactId);
            if (!contact || contact.is_zakat_eligible !== 1) {
                throw new Error('Seçilen cari hesap zekat almaya uygun değildir! Zekat kasasından bu kişiye ödeme yapılamaz.');
            }
        }

        // Bakiye kontrolü (gider ise)
        if (direction === 'gider' && wallet.current_balance < numericAmount) {
            throw new Error('Kafeste yetersiz bakiye! İşlem gerçekleştirilemedi.');
        }

        // İşlemi kaydet
        const insertStmt = db.prepare(`
            INSERT INTO transactions (
                wallet_id, direction, amount, transaction_type_id, 
                contact_id, project_id, description, receipt_no, 
                transaction_date, created_by
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        insertStmt.run(
            walletId, direction, numericAmount, typeId, 
            contactId, projectId, description, receipt_no, 
            transaction_date, userId
        );

        // Cüzdan bakiyesini güncelle
        let newBalance = wallet.current_balance;
        if (direction === 'gelir') {
            newBalance += numericAmount;
        } else if (direction === 'gider') {
            newBalance -= numericAmount;
        }
        
        db.prepare('UPDATE wallets SET current_balance = ? WHERE id = ?').run(newBalance, walletId);

        // Proje bütçesini güncelle
        if (projectId) {
            if (direction === 'gelir') {
                db.prepare('UPDATE projects SET collected_amount = collected_amount + ? WHERE id = ?').run(numericAmount, projectId);
            } else if (direction === 'gider') {
                db.prepare('UPDATE projects SET spent_amount = spent_amount + ? WHERE id = ?').run(numericAmount, projectId);
            }
        }

        db.exec('COMMIT');
        res.redirect(req.headers.referer || `/finans/hesaplar/${wallet.account_group_id}`);
    } catch (error) {
        db.exec('ROLLBACK');
        console.error('İşlem kaydedilirken hata:', error);
        res.status(400).render('errors/500', {
            title: 'İşlem Başarısız',
            error: error.message || 'Finansal işlem kaydedilemedi.'
        });
    }
});

// ==========================================
// 3. VİRMAN (İÇ TRANSFER) İŞLEMİ
// ==========================================
router.post('/transfer', checkPermission('finance:full'), (req, res) => {
    const { 
        source_wallet_id, target_wallet_id, amount, 
        exchange_rate, description, transaction_date 
    } = req.body;

    if (!source_wallet_id || !target_wallet_id || !amount || !transaction_date) {
        return res.status(400).send('Eksik alanlar var.');
    }

    const srcWalletId = parseInt(source_wallet_id);
    const tgtWalletId = parseInt(target_wallet_id);
    const numericAmount = parseFloat(amount);
    const rate = exchange_rate ? parseFloat(exchange_rate) : 1.0;
    const targetAmount = numericAmount * rate;
    const userId = req.session.user.id;

    db.exec('BEGIN');
    try {
        // Cüzdanları sorgula
        const srcWallet = db.prepare('SELECT w.*, ag.name as group_name FROM wallets w INNER JOIN account_groups ag ON w.account_group_id = ag.id WHERE w.id = ?').get(srcWalletId);
        const tgtWallet = db.prepare('SELECT w.*, ag.name as group_name FROM wallets w INNER JOIN account_groups ag ON w.account_group_id = ag.id WHERE w.id = ?').get(tgtWalletId);

        if (!srcWallet || !tgtWallet) {
            throw new Error('Kaynak veya hedef cüzdan bulunamadı.');
        }

        if (srcWallet.current_balance < numericAmount) {
            throw new Error('Kaynak cüzdanda yetersiz bakiye.');
        }

        // 1. Giden Virman Kaydı (Gelir/Gider tipi olarak virman_giden)
        const insertGiden = db.prepare(`
            INSERT INTO transactions (
                wallet_id, direction, amount, description, 
                transaction_date, created_by
            ) VALUES (?, 'virman_giden', ?, ?, ?, ?)
        `);
        const gidenRes = insertGiden.run(
            srcWalletId, numericAmount, 
            description || `${tgtWallet.group_name} (${tgtWallet.currency}) hesabına virman`, 
            transaction_date, userId
        );
        const gidenTxId = gidenRes.lastInsertRowid;

        // 2. Gelen Virman Kaydı (virman_gelen)
        const insertGelen = db.prepare(`
            INSERT INTO transactions (
                wallet_id, direction, amount, exchange_rate, linked_transaction_id, 
                description, transaction_date, created_by
            ) VALUES (?, 'virman_gelen', ?, ?, ?, ?, ?, ?)
        `);
        const gelenRes = insertGelen.run(
            tgtWalletId, targetAmount, rate, gidenTxId,
            description || `${srcWallet.group_name} (${srcWallet.currency}) hesabından virman`, 
            transaction_date, userId
        );
        const gelenTxId = gelenRes.lastInsertRowid;

        // Giden kayda gelenin ID'sini bağla
        db.prepare('UPDATE transactions SET linked_transaction_id = ? WHERE id = ?').run(gelenTxId, gidenTxId);

        // 3. Cüzdan Bakiyelerini Güncelle
        db.prepare('UPDATE wallets SET current_balance = current_balance - ? WHERE id = ?').run(numericAmount, srcWalletId);
        db.prepare('UPDATE wallets SET current_balance = current_balance + ? WHERE id = ?').run(targetAmount, tgtWalletId);

        db.exec('COMMIT');
        res.redirect(req.headers.referer || `/finans/hesaplar/${srcWallet.account_group_id}`);
    } catch (error) {
        db.exec('ROLLBACK');
        console.error('Transfer gerçekleştirilirken hata:', error);
        res.status(400).render('errors/500', {
            title: 'Transfer Başarısız',
            error: error.message || 'Virman transfer işlemi gerçekleştirilemedi.'
        });
    }
});

// ==========================================
// 4. İŞLEM İPTALİ (SİLME)
// ==========================================
router.post('/islemler/:id/iptal', checkPermission('finance:full'), (req, res) => {
    const txId = parseInt(req.params.id);

    db.exec('BEGIN');
    try {
        const txn = db.prepare('SELECT * FROM transactions WHERE id = ?').get(txId);
        if (!txn) {
            throw new Error('İşlem bulunamadı.');
        }

        if (txn.is_locked === 1) {
            throw new Error('Bu işlem kilitlidir ve iptal edilemez (Maaş/Burs tahakkuku veya onaylı işlem).');
        }

        // Cüzdan bilgilerini çek
        const wallet = db.prepare('SELECT * FROM wallets WHERE id = ?').get(txn.wallet_id);
        if (!wallet) {
            throw new Error('İşleme ait cüzdan bulunamadı.');
        }

        if (txn.direction === 'gelir') {
            // Gelir iptali -> cüzdandan düş
            if (wallet.current_balance < txn.amount) {
                throw new Error('Cüzdan bakiyesi bu geliri düşmek için yetersiz.');
            }
            db.prepare('UPDATE wallets SET current_balance = current_balance - ? WHERE id = ?').run(txn.amount, txn.wallet_id);
            
            // Proje bütçesini güncelle
            if (txn.project_id) {
                db.prepare('UPDATE projects SET collected_amount = MAX(0, collected_amount - ?) WHERE id = ?').run(txn.amount, txn.project_id);
            }

        } else if (txn.direction === 'gider') {
            // Gider iptali -> cüzdana geri ekle
            db.prepare('UPDATE wallets SET current_balance = current_balance + ? WHERE id = ?').run(txn.amount, txn.wallet_id);
            
            // Proje bütçesini güncelle
            if (txn.project_id) {
                db.prepare('UPDATE projects SET spent_amount = MAX(0, spent_amount - ?) WHERE id = ?').run(txn.amount, txn.project_id);
            }

        } else if (txn.direction === 'virman_giden' || txn.direction === 'virman_gelen') {
            // Virman iptali -> Her iki işlemi de iptal etmeli
            const linkedTxn = db.prepare('SELECT * FROM transactions WHERE id = ?').get(txn.linked_transaction_id);
            if (!linkedTxn) {
                throw new Error('Bağlantılı transfer kaydı bulunamadı.');
            }

            const srcTxn = txn.direction === 'virman_giden' ? txn : linkedTxn;
            const tgtTxn = txn.direction === 'virman_gelen' ? txn : linkedTxn;

            const srcWallet = db.prepare('SELECT * FROM wallets WHERE id = ?').get(srcTxn.wallet_id);
            const tgtWallet = db.prepare('SELECT * FROM wallets WHERE id = ?').get(tgtTxn.wallet_id);

            // Hedef cüzdandan düş (gelen virman düşülür)
            if (tgtWallet.current_balance < tgtTxn.amount) {
                throw new Error(`Hedef cüzdanda (${tgtWallet.currency}) bakiye yetersiz olduğundan virman iptal edilemiyor.`);
            }

            db.prepare('UPDATE wallets SET current_balance = current_balance - ? WHERE id = ?').run(tgtTxn.amount, tgtTxn.wallet_id);
            // Kaynak cüzdana geri ekle (giden virman geri eklenir)
            db.prepare('UPDATE wallets SET current_balance = current_balance + ? WHERE id = ?').run(srcTxn.amount, srcTxn.wallet_id);

            // Her iki kaydı da sil
            db.prepare('DELETE FROM transactions WHERE id = ?').run(srcTxn.id);
            db.prepare('DELETE FROM transactions WHERE id = ?').run(tgtTxn.id);
            
            db.exec('COMMIT');
            return res.redirect(req.headers.referer || `/finans/hesaplar`);
        }

        // Normal işlemi sil
        db.prepare('DELETE FROM transactions WHERE id = ?').run(txId);

        db.exec('COMMIT');
        res.redirect(req.headers.referer || `/finans/hesaplar`);
    } catch (error) {
        db.exec('ROLLBACK');
        console.error('İşlem iptal edilirken hata:', error);
        res.status(400).render('errors/500', {
            title: 'İşlem İptal Edilemedi',
            error: error.message || 'Finansal işlem iptal edilemedi.'
        });
    }
});

// ==========================================
// 5. İŞLEM GEÇMİŞİ (FİLTRELİ)
// ==========================================
router.get('/islemler', checkPermission('finance:full'), (req, res) => {
    const { start_date, end_date, direction, wallet_id, project_id, contact_id } = req.query;

    try {
        let sql = `
            SELECT t.*, w.currency, ag.name as group_name, c.name as contact_name, p.name as project_name, tt.name as type_name, u.full_name as user_name
            FROM transactions t
            INNER JOIN wallets w ON t.wallet_id = w.id
            INNER JOIN account_groups ag ON w.account_group_id = ag.id
            LEFT JOIN contacts c ON t.contact_id = c.id
            LEFT JOIN projects p ON t.project_id = p.id
            LEFT JOIN transaction_types tt ON t.transaction_type_id = tt.id
            LEFT JOIN users u ON t.created_by = u.id
            WHERE 1=1
        `;
        const params = [];

        if (start_date) {
            sql += ` AND t.transaction_date >= ?`;
            params.push(start_date);
        }
        if (end_date) {
            sql += ` AND t.transaction_date <= ?`;
            params.push(end_date);
        }
        if (direction) {
            sql += ` AND t.direction = ?`;
            params.push(direction);
        }
        if (wallet_id) {
            sql += ` AND t.wallet_id = ?`;
            params.push(parseInt(wallet_id));
        }
        if (project_id) {
            sql += ` AND t.project_id = ?`;
            params.push(parseInt(project_id));
        }
        if (contact_id) {
            sql += ` AND t.contact_id = ?`;
            params.push(parseInt(contact_id));
        }

        sql += ` ORDER BY t.transaction_date DESC, t.id DESC LIMIT 500`;

        const transactions = db.prepare(sql).all(params);

        // Filtre formları için yardımcı listeler
        const wallets = db.prepare(`
            SELECT w.id, w.currency, ag.name as group_name 
            FROM wallets w 
            INNER JOIN account_groups ag ON w.account_group_id = ag.id 
            WHERE w.is_active = 1
            ORDER BY ag.name ASC, w.currency ASC
        `).all();
        
        const projects = db.prepare("SELECT id, name FROM projects WHERE status = 'devam' ORDER BY name ASC").all();
        const contacts = db.prepare("SELECT id, name FROM contacts WHERE is_active = 1 ORDER BY name ASC").all();

        res.render('finance/transactions', {
            title: 'İşlem Geçmişi',
            transactions,
            wallets,
            projects,
            contacts,
            filters: req.query,
            formatMoney,
            formatDate
        });
    } catch (error) {
        console.error('İşlem geçmişi yüklenirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'İşlem geçmişi yüklenemedi.'
        });
    }
});

module.exports = router;
