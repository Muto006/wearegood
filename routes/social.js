const express = require('express');
const router = express.Router();
const { db } = require('../config/database');
const { requireAuth } = require('../middleware/auth');
const { checkPermission } = require('../middleware/rbac');
const { formatDate, formatMoney } = require('../utils/helpers');

// Tüm sosyal yardım işlemleri için kimlik doğrulama zorunlu
router.use(requireAuth);

// ==========================================
// 1. HANELER VE SOSYAL İNCELEME
// ==========================================
router.get('/haneler', checkPermission('social:read', 'social:full'), (req, res) => {
    try {
        // Haneleri listele
        const households = db.prepare(`
            SELECT h.*, c.name as contact_name, c.phone as contact_phone, u.full_name as surveyor_name,
                   (SELECT COUNT(*) FROM household_members WHERE household_id = h.id) as member_count
            FROM households h
            INNER JOIN contacts c ON h.contact_id = c.id
            LEFT JOIN users u ON h.surveyor_id = u.id
            ORDER BY h.id DESC
        `).all();

        // Yeni hane oluşturmak için ihtiyaç sahibi olarak atanabilecek cariler
        const contacts = db.prepare(`
            SELECT c.id, c.name FROM contacts c
            LEFT JOIN contact_roles cr ON c.id = cr.contact_id
            WHERE c.is_active = 1 AND (cr.role = 'ihtiyac_sahibi' OR cr.role IS NULL)
            GROUP BY c.id
            ORDER BY c.name ASC
        `).all();

        res.render('social/households', {
            title: 'Sosyal İnceleme Haneleri',
            households,
            contacts,
            formatDate,
            formatMoney
        });
    } catch (error) {
        console.error('Haneler yüklenirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Hane listesi yüklenemedi.'
        });
    }
});

// Yeni Hane Kaydı Oluşturma
router.post('/haneler', checkPermission('social:full'), (req, res) => {
    const { 
        contact_id, monthly_income, monthly_expense, rent_expense, 
        utility_expense, medical_expense, other_income, address, notes, survey_date 
    } = req.body;

    if (!contact_id) {
        return res.status(400).send('Cari kart seçimi zorunludur.');
    }

    try {
        const contactId = parseInt(contact_id);
        const income = monthly_income ? parseFloat(monthly_income) : 0.0;
        const expense = monthly_expense ? parseFloat(monthly_expense) : 0.0;
        const rent = rent_expense ? parseFloat(rent_expense) : 0.0;
        const utility = utility_expense ? parseFloat(utility_expense) : 0.0;
        const medical = medical_expense ? parseFloat(medical_expense) : 0.0;
        const otherInc = other_income ? parseFloat(other_income) : 0.0;
        const sDate = survey_date || null;
        const userId = req.session.user.id;

        db.prepare(`
            INSERT INTO households (
                contact_id, monthly_income, monthly_expense, rent_expense,
                utility_expense, medical_expense, other_income, address, 
                notes, survey_date, surveyor_id
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(contactId, income, expense, rent, utility, medical, otherInc, address, notes, sDate, userId);

        res.redirect('/sosyal/haneler');
    } catch (error) {
        console.error('Hane oluşturulurken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Hane kaydı oluşturulamadı.'
        });
    }
});

// Hane Detay Sayfası (Üyeler ve Yardım Talepleri)
router.get('/haneler/:id', checkPermission('social:read', 'social:full'), (req, res) => {
    const householdId = parseInt(req.params.id);

    try {
        const household = db.prepare(`
            SELECT h.*, c.name as contact_name, c.phone as contact_phone, c.email as contact_email, u.full_name as surveyor_name
            FROM households h
            INNER JOIN contacts c ON h.contact_id = c.id
            LEFT JOIN users u ON h.surveyor_id = u.id
            WHERE h.id = ?
        `).get(householdId);

        if (!household) {
            return res.status(404).render('errors/404', { title: 'Hane Bulunamadı' });
        }

        // Hane Üyeleri
        const members = db.prepare('SELECT * FROM household_members WHERE household_id = ? ORDER BY id ASC').all(householdId);

        // Hane Yardım Talepleri
        const requests = db.prepare(`
            SELECT nr.*, u.full_name as reviewer_name
            FROM need_requests nr
            LEFT JOIN users u ON nr.approved_by = u.id
            WHERE nr.household_id = ?
            ORDER BY nr.id DESC
        `).all(householdId);

        // Ayni yardımlar için aktif stok kalemleri listesi (Ödeme/karşılama ekranı için)
        const stockItems = db.prepare(`
            SELECT s.id, s.name, s.quantity, s.unit, w.name as warehouse_name
            FROM stock_items s
            INNER JOIN warehouses w ON s.warehouse_id = w.id
            WHERE s.is_active = 1
            ORDER BY s.name ASC
        `).all();

        // Nakdi yardımlar için aktif cüzdanlar
        const wallets = db.prepare(`
            SELECT w.id, w.currency, ag.name as group_name, w.current_balance
            FROM wallets w
            INNER JOIN account_groups ag ON w.account_group_id = ag.id
            WHERE w.is_active = 1
            ORDER BY ag.name ASC, w.currency ASC
        `).all();

        res.render('social/household-detail', {
            title: `${household.contact_name} Hanesi`,
            household,
            members,
            requests,
            stockItems,
            wallets,
            formatDate,
            formatMoney
        });
    } catch (error) {
        console.error('Hane detay yüklenirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Hane detayları yüklenemedi.'
        });
    }
});

// Hane Bilgileri Düzenleme
router.post('/haneler/:id/duzenle', checkPermission('social:full'), (req, res) => {
    const householdId = parseInt(req.params.id);
    const { 
        monthly_income, monthly_expense, rent_expense, 
        utility_expense, medical_expense, other_income, address, notes, survey_date 
    } = req.body;

    try {
        const income = monthly_income ? parseFloat(monthly_income) : 0.0;
        const expense = monthly_expense ? parseFloat(monthly_expense) : 0.0;
        const rent = rent_expense ? parseFloat(rent_expense) : 0.0;
        const utility = utility_expense ? parseFloat(utility_expense) : 0.0;
        const medical = medical_expense ? parseFloat(medical_expense) : 0.0;
        const otherInc = other_income ? parseFloat(other_income) : 0.0;
        const sDate = survey_date || null;

        db.prepare(`
            UPDATE households SET
                monthly_income = ?, monthly_expense = ?, rent_expense = ?,
                utility_expense = ?, medical_expense = ?, other_income = ?, 
                address = ?, notes = ?, survey_date = ?, updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
        `).run(income, expense, rent, utility, medical, otherInc, address, notes, sDate, householdId);

        res.redirect(`/sosyal/haneler/${householdId}`);
    } catch (error) {
        console.error('Hane güncellenirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Hane bilgileri güncellenemedi.'
        });
    }
});

// Haneye Üye Ekleme
router.post('/haneler/:id/uye', checkPermission('social:full'), (req, res) => {
    const householdId = parseInt(req.params.id);
    const { tc_no, name, relation, age, education_level, is_employed, notes } = req.body;

    if (!name || !relation) {
        return res.status(400).send('Üye adı ve yakınlık derecesi zorunludur.');
    }

    try {
        const memberAge = age ? parseInt(age) : null;
        const employed = is_employed ? 1 : 0;

        db.prepare(`
            INSERT INTO household_members (
                household_id, tc_no, name, relation, age, education_level, is_employed, notes
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `).run(householdId, tc_no, name, relation, memberAge, education_level, employed, notes);

        res.redirect(`/sosyal/haneler/${householdId}`);
    } catch (error) {
        console.error('Hane üyesi eklenirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Hane üyesi eklenemedi.'
        });
    }
});

// Haneden Üye Silme
router.post('/haneler/:id/uye/:memberId/sil', checkPermission('social:full'), (req, res) => {
    const householdId = parseInt(req.params.id);
    const memberId = parseInt(req.params.memberId);

    try {
        db.prepare('DELETE FROM household_members WHERE id = ? AND household_id = ?').run(memberId, householdId);
        res.redirect(`/sosyal/haneler/${householdId}`);
    } catch (error) {
        console.error('Hane üyesi silinirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Hane üyesi silinemedi.'
        });
    }
});

// ==========================================
// 2. İHTİYAÇ HAVUZU VE YARDIM TALEPLERİ
// ==========================================
router.get('/ihtiyaclar', checkPermission('social:read', 'social:full'), (req, res) => {
    try {
        // İhtiyaç havuzu listesini çek
        const requests = db.prepare(`
            SELECT nr.*, c.name as contact_name, c.phone as contact_phone, h.address as household_address,
                   u_c.full_name as creator_name, u_a.full_name as reviewer_name
            FROM need_requests nr
            LEFT JOIN contacts c ON nr.contact_id = c.id
            LEFT JOIN households h ON nr.household_id = h.id
            LEFT JOIN users u_c ON nr.created_by = u_c.id
            LEFT JOIN users u_a ON nr.approved_by = u_a.id
            ORDER BY nr.id DESC
        `).all();

        // Dropdown için haneler
        const households = db.prepare(`
            SELECT h.id, c.name FROM households h
            INNER JOIN contacts c ON h.contact_id = c.id
            ORDER BY c.name ASC
        `).all();

        // Dropdown için cari kartlar
        const contacts = db.prepare("SELECT id, name FROM contacts WHERE is_active = 1 ORDER BY name ASC").all();

        // Stok kalemleri listesi (Ayni yardım ödemesi için)
        const stockItems = db.prepare(`
            SELECT s.id, s.name, s.quantity, s.unit, w.name as warehouse_name
            FROM stock_items s
            INNER JOIN warehouses w ON s.warehouse_id = w.id
            WHERE s.is_active = 1
            ORDER BY s.name ASC
        `).all();

        // Cüzdanlar listesi (Nakdi yardım ödemesi için)
        const wallets = db.prepare(`
            SELECT w.id, w.currency, ag.name as group_name, w.current_balance
            FROM wallets w
            INNER JOIN account_groups ag ON w.account_group_id = ag.id
            WHERE w.is_active = 1
            ORDER BY ag.name ASC, w.currency ASC
        `).all();

        res.render('social/needs-pool', {
            title: 'Sosyal Yardım İhtiyaç Havuzu',
            requests,
            households,
            contacts,
            stockItems,
            wallets,
            formatDate,
            formatMoney
        });
    } catch (error) {
        console.error('İhtiyaç havuzu yüklenirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'İhtiyaç havuzu listesi yüklenemedi.'
        });
    }
});

// Yeni İhtiyaç Talebi Oluşturma
router.post('/ihtiyaclar', checkPermission('social:full'), (req, res) => {
    const { household_id, contact_id, type, item_description, quantity, amount, notes } = req.body;

    if (!type || !item_description) {
        return res.status(400).send('Eksik alanlar var.');
    }

    try {
        const hldId = household_id ? parseInt(household_id) : null;
        let cntId = contact_id ? parseInt(contact_id) : null;
        const qty = quantity ? parseInt(quantity) : 1;
        const amt = amount ? parseFloat(amount) : 0.0;
        const creatorId = req.session.user.id;

        // Eğer hane seçildiyse ve cari kart boşsa, hanenin başındaki cariyi bul
        if (hldId && !cntId) {
            const hContact = db.prepare('SELECT contact_id FROM households WHERE id = ?').get(hldId);
            if (hContact) {
                cntId = hContact.contact_id;
            }
        }

        db.prepare(`
            INSERT INTO need_requests (
                household_id, contact_id, type, item_description, quantity, amount, 
                status, notes, created_by
            ) VALUES (?, ?, ?, ?, ?, ?, 'bekliyor', ?, ?)
        `).run(hldId, cntId, type, item_description, qty, amt, notes, creatorId);

        res.redirect(req.headers.referer || '/sosyal/ihtiyaclar');
    } catch (error) {
        console.error('Talebi eklerken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Sosyal yardım talebi oluşturulamadı.'
        });
    }
});

// Yardım Talebi Durum Güncelleme ve Karşılama
router.post('/ihtiyaclar/:id/durum', checkPermission('social:full'), (req, res) => {
    const requestId = parseInt(req.params.id);
    const { status, notes, wallet_id, stock_item_id } = req.body;

    db.exec('BEGIN');
    try {
        const request = db.prepare('SELECT * FROM need_requests WHERE id = ?').get(requestId);
        if (!request) {
            throw new Error('Talep bulunamadı.');
        }

        if (request.status === 'karsilandi') {
            throw new Error('Bu talep zaten karşılanmış durumdadır.');
        }

        const reviewerId = req.session.user.id;

        if (status === 'karsilandi') {
            // ==============================================
            // NAKDİ YARDIM TALEBİNİ KARŞILAMA (Kasa Çıkışı)
            // ==============================================
            if (request.type === 'nakdi') {
                if (!wallet_id) {
                    throw new Error('Nakdi yardımlar için ödeme kasası/cüzdan seçilmelidir.');
                }
                const walletId = parseInt(wallet_id);

                const wallet = db.prepare('SELECT w.*, ag.name as group_name, ag.fund_type FROM wallets w INNER JOIN account_groups ag ON w.account_group_id = ag.id WHERE w.id = ?').get(walletId);
                if (!wallet) {
                    throw new Error('Ödeme yapılacak cüzdan bulunamadı.');
                }

                // Fıkhi Denetim (Zekat Uygunluğu)
                if (wallet.fund_type === 'zekat') {
                    const contact = db.prepare('SELECT is_zakat_eligible FROM contacts WHERE id = ?').get(request.contact_id);
                    if (!contact || contact.is_zakat_eligible !== 1) {
                        throw new Error('Seçilen ihtiyaç sahibi cari hesabı zekat almaya uygun değildir! Zekat kasasından ödeme yapılamaz.');
                    }
                }

                if (wallet.current_balance < request.amount) {
                    throw new Error(`Kasa cüzdanında yetersiz bakiye! Gerekli: ₺ ${request.amount.toLocaleString('tr-TR')}`);
                }

                // Cüzdanı düş
                db.prepare('UPDATE wallets SET current_balance = current_balance - ? WHERE id = ?').run(request.amount, walletId);

                // Finansal işlem kaydı at (Nakdi Yardım - Gider)
                let txType = db.prepare("SELECT id FROM transaction_types WHERE name = 'Nakdi Yardım' AND direction = 'gider'").get();
                const txTypeId = txType ? txType.id : null;

                const insertTx = db.prepare(`
                    INSERT INTO transactions (
                        wallet_id, direction, amount, transaction_type_id, 
                        contact_id, description, is_locked, transaction_date, created_by
                    ) VALUES (?, 'gider', ?, ?, ?, ?, 1, DATE('now'), ?)
                `);
                insertTx.run(
                    walletId, request.amount, txTypeId, request.contact_id,
                    `Yardım Talebi Karşılama: ${request.item_description}`,
                    reviewerId
                );

            // ==============================================
            // AYNİ YARDIM TALEBİNİ KARŞILAMA (Stok Düşümü)
            // ==============================================
            } else if (request.type === 'ayni') {
                if (stock_item_id) { // Stoktan düşülecekse
                    const stockItemId = parseInt(stock_item_id);
                    const stock = db.prepare('SELECT * FROM stock_items WHERE id = ?').get(stockItemId);

                    if (!stock) {
                        throw new Error('Seçilen stok kalemi bulunamadı.');
                    }

                    if (stock.quantity < request.quantity) {
                        throw new Error(`Stokta yeterli miktar yok! Depodaki: ${stock.quantity} ${stock.unit}`);
                    }

                    // Stok miktarını düş
                    db.prepare('UPDATE stock_items SET quantity = quantity - ? WHERE id = ?').run(request.quantity, stockItemId);

                    // Stok hareket kaydı (Çıkış)
                    db.prepare(`
                        INSERT INTO stock_movements (
                            stock_item_id, movement_type, quantity, contact_id, 
                            need_request_id, description, created_by
                        ) VALUES (?, 'cikis', ?, ?, ?, ?, ?)
                    `).run(
                        stockItemId, request.quantity, request.contact_id,
                        requestId, `Sosyal yardım talebi kapsamında çıkış: ${request.item_description}`,
                        reviewerId
                    );
                }
            }

            // Talebi güncelle
            db.prepare(`
                UPDATE need_requests SET
                    status = 'karsilandi',
                    approved_by = ?,
                    delivered_at = CURRENT_TIMESTAMP,
                    notes = ?,
                    updated_at = CURRENT_TIMESTAMP
                WHERE id = ?
            `).run(reviewerId, notes || request.notes, requestId);

        } else {
            // Sadece Onay veya Red durumu
            db.prepare(`
                UPDATE need_requests SET
                    status = ?,
                    approved_by = ?,
                    notes = ?,
                    updated_at = CURRENT_TIMESTAMP
                WHERE id = ?
            `).run(status, reviewerId, notes || request.notes, requestId);
        }

        db.exec('COMMIT');
        res.redirect(req.headers.referer || '/sosyal/ihtiyaclar');
    } catch (error) {
        db.exec('ROLLBACK');
        console.error('Talep onay/karşılama hatası:', error);
        res.status(400).render('errors/500', {
            title: 'İşlem Başarısız',
            error: error.message || 'Talep durumu güncellenemedi.'
        });
    }
});

// ==========================================
// 3. STOK VE DEPO YÖNETİMİ
// ==========================================
router.get('/stok', checkPermission('social:read', 'social:full'), (req, res) => {
    try {
        // Stok kalemlerini listele
        const stockItems = db.prepare(`
            SELECT s.*, w.name as warehouse_name
            FROM stock_items s
            INNER JOIN warehouses w ON s.warehouse_id = w.id
            WHERE s.is_active = 1
            ORDER BY s.name ASC
        `).all();

        // Depoları çek
        const warehouses = db.prepare('SELECT * FROM warehouses WHERE is_active = 1 ORDER BY name ASC').all();

        // Tedarikçileri çek (Cari kayıtlarından, stok girişi için)
        const suppliers = db.prepare(`
            SELECT c.id, c.name FROM contacts c
            INNER JOIN contact_roles cr ON c.id = cr.contact_id
            WHERE c.is_active = 1 AND cr.role = 'tedarikci'
            ORDER BY c.name ASC
        `).all();

        // Son 100 stok hareketi
        const movements = db.prepare(`
            SELECT sm.*, s.name as item_name, s.unit, c.name as contact_name, nr.item_description, u.full_name as user_name
            FROM stock_movements sm
            INNER JOIN stock_items s ON sm.stock_item_id = s.id
            LEFT JOIN contacts c ON sm.contact_id = c.id
            LEFT JOIN need_requests nr ON sm.need_request_id = nr.id
            LEFT JOIN users u ON sm.created_by = u.id
            ORDER BY sm.created_at DESC
            LIMIT 100
        `).all();

        res.render('social/stock', {
            title: 'Stok ve Depo Yönetimi',
            stockItems,
            warehouses,
            suppliers,
            movements,
            formatDate,
            formatMoney
        });
    } catch (error) {
        console.error('Stok listelenirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Stok listesi yüklenemedi.'
        });
    }
});

// Yeni Depo Ekleme
router.post('/stok/depo', checkPermission('social:full'), (req, res) => {
    const { name, location } = req.body;

    if (!name) {
        return res.status(400).send('Depo adı zorunludur.');
    }

    try {
        db.prepare('INSERT INTO warehouses (name, location, is_active) VALUES (?, ?, 1)')
            .run(name, location);
        res.redirect('/sosyal/stok');
    } catch (error) {
        console.error('Depo eklenirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Depo kaydı eklenemedi.'
        });
    }
});

// Yeni Stok Kalemi Ekleme
router.post('/stok/kalem', checkPermission('social:full'), (req, res) => {
    const { name, category, warehouse_id, quantity, unit, unit_cost, min_stock_level } = req.body;

    if (!name || !warehouse_id) {
        return res.status(400).send('Stok adı ve depo seçimi zorunludur.');
    }

    try {
        const whId = parseInt(warehouse_id);
        const qty = quantity ? parseInt(quantity) : 0;
        const cost = unit_cost ? parseFloat(unit_cost) : 0.0;
        const minLvl = min_stock_level ? parseInt(min_stock_level) : 0;

        db.prepare(`
            INSERT INTO stock_items (
                name, category, warehouse_id, quantity, unit, unit_cost, min_stock_level, is_active
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 1)
        `).run(name, category, whId, qty, unit || 'adet', cost, minLvl);

        res.redirect('/sosyal/stok');
    } catch (error) {
        console.error('Stok kalemi eklenirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Stok kalemi oluşturulamadı.'
        });
    }
});

// Manuel Stok Hareketi (Giriş/Çıkış) Ekleme
router.post('/stok/hareket', checkPermission('social:full'), (req, res) => {
    const { stock_item_id, movement_type, quantity, contact_id, description } = req.body;

    if (!stock_item_id || !movement_type || !quantity) {
        return res.status(400).send('Eksik alanlar var.');
    }

    const itemId = parseInt(stock_item_id);
    const qty = parseInt(quantity);
    const cntId = contact_id ? parseInt(contact_id) : null;
    const userId = req.session.user.id;

    db.exec('BEGIN');
    try {
        const stock = db.prepare('SELECT * FROM stock_items WHERE id = ?').get(itemId);
        if (!stock) {
            throw new Error('Stok kalemi bulunamadı.');
        }

        if (movement_type === 'cikis' && stock.quantity < qty) {
            throw new Error(`Depoda yeterli ürün yok! Mevcut: ${stock.quantity} ${stock.unit}`);
        }

        // Stok miktarını güncelle
        let newQty = stock.quantity;
        if (movement_type === 'giris') {
            newQty += qty;
        } else if (movement_type === 'cikis') {
            newQty -= qty;
        }

        db.prepare('UPDATE stock_items SET quantity = ? WHERE id = ?').run(newQty, itemId);

        // Hareketi kaydet
        db.prepare(`
            INSERT INTO stock_movements (
                stock_item_id, movement_type, quantity, contact_id, description, created_by
            ) VALUES (?, ?, ?, ?, ?, ?)
        `).run(itemId, movement_type, qty, cntId, description, userId);

        db.exec('COMMIT');
        res.redirect('/sosyal/stok');
    } catch (error) {
        db.exec('ROLLBACK');
        console.error('Stok hareketi kaydedilirken hata:', error);
        res.status(400).render('errors/500', {
            title: 'İşlem Başarısız',
            error: error.message || 'Stok hareketi kaydedilemedi.'
        });
    }
});

// 7. Hane İnceleme Dosyasını Silme
router.post('/haneler/:id/sil', checkPermission('social:full'), (req, res) => {
    const householdId = parseInt(req.params.id);
    db.exec('BEGIN');
    try {
        // Hane ile ilişkili talepleri (need_requests) sil
        db.prepare('DELETE FROM need_requests WHERE household_id = ?').run(householdId);
        // Hane ile ilişkili aile üyelerini sil
        db.prepare('DELETE FROM household_members WHERE household_id = ?').run(householdId);
        // Haneyi sil
        db.prepare('DELETE FROM households WHERE id = ?').run(householdId);
        
        db.exec('COMMIT');
        res.redirect('/sosyal/haneler');
    } catch (error) {
        db.exec('ROLLBACK');
        console.error('Hane silinirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Hane dosyası silinemedi.'
        });
    }
});

// 8. İhtiyaç/Yardım Talebini Silme
router.post('/ihtiyaclar/:id/sil', checkPermission('social:full'), (req, res) => {
    const requestId = parseInt(req.params.id);
    try {
        const reqData = db.prepare('SELECT status, household_id FROM need_requests WHERE id = ?').get(requestId);
        if (!reqData) {
            return res.status(404).send('Yardım talebi bulunamadı.');
        }
        
        if (reqData.status === 'karsilandi') {
            return res.status(400).render('errors/500', {
                title: 'Hata',
                error: 'Karşılanmış yardım talepleri silinemez.'
            });
        }
        
        db.prepare('DELETE FROM need_requests WHERE id = ?').run(requestId);
        
        const referer = req.headers.referer || '/sosyal/ihtiyaclar';
        res.redirect(referer);
    } catch (error) {
        console.error('Yardım talebi silinirken hata:', error);
        res.status(500).render('errors/500', {
            title: 'Sunucu Hatası',
            error: 'Yardım talebi silinemedi.'
        });
    }
});

module.exports = router;
