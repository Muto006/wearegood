const { DatabaseSync } = require('node:sqlite');
const path = require('path');
const fs = require('fs');
const bcrypt = require('bcryptjs');

const dbDir = path.resolve('./data');
if (!fs.existsSync(dbDir)) {
    fs.mkdirSync(dbDir, { recursive: true });
}

const dbPath = process.env.DB_PATH || './data/iyilikteyiz.db';
const db = new DatabaseSync(dbPath);

db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA foreign_keys = ON');

function initializeDatabase() {
    // ==========================================
    // 1. roles - Sistem rolleri
    // ==========================================
    db.exec(`CREATE TABLE IF NOT EXISTS roles (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE,
        display_name TEXT NOT NULL,
        permissions TEXT DEFAULT '{}',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // ==========================================
    // 2. users - Kullanıcılar
    // ==========================================
    db.exec(`CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL UNIQUE,
        email TEXT UNIQUE,
        password_hash TEXT NOT NULL,
        full_name TEXT,
        role_id INTEGER REFERENCES roles(id),
        is_active INTEGER DEFAULT 1,
        last_login DATETIME,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // ==========================================
    // 3. departments - Masraf merkezleri / Departmanlar
    // ==========================================
    db.exec(`CREATE TABLE IF NOT EXISTS departments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        description TEXT,
        is_active INTEGER DEFAULT 1,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // ==========================================
    // 4. contacts - Cari kartlar (Bağışçı, Tedarikçi, Öğrenci, İhtiyaç Sahibi, Mütevelli)
    // ==========================================
    db.exec(`CREATE TABLE IF NOT EXISTS contacts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        type TEXT NOT NULL CHECK(type IN ('bireysel', 'kurumsal')),
        name TEXT NOT NULL,
        phone TEXT,
        email TEXT,
        address TEXT,
        city TEXT,
        country TEXT,
        tc_no TEXT,
        passport_no TEXT,
        mother_name TEXT,
        father_name TEXT,
        birth_place TEXT,
        birth_date DATE,
        company_title TEXT,
        authorized_person TEXT,
        tax_office TEXT,
        tax_no TEXT,
        iban TEXT,
        is_zakat_eligible INTEGER DEFAULT 0,
        notes TEXT,
        is_active INTEGER DEFAULT 1,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // ==========================================
    // 5. contact_roles - Cari rolleri (çoklu rol desteği)
    // ==========================================
    db.exec(`CREATE TABLE IF NOT EXISTS contact_roles (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        contact_id INTEGER NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
        role TEXT NOT NULL CHECK(role IN ('bagisci', 'tedarikci', 'mutevelli', 'ogrenci', 'ihtiyac_sahibi')),
        UNIQUE(contact_id, role)
    )`);

    // ==========================================
    // 6. account_groups - Hesap grupları (Kasalar)
    // ==========================================
    db.exec(`CREATE TABLE IF NOT EXISTS account_groups (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        group_type TEXT NOT NULL CHECK(group_type IN ('fiziksel', 'emanet')),
        fund_type TEXT NOT NULL CHECK(fund_type IN ('zekat', 'sadaka', 'genel', 'kurban', 'fitre', 'egitim')),
        trustee_contact_id INTEGER REFERENCES contacts(id),
        description TEXT,
        is_active INTEGER DEFAULT 1,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // ==========================================
    // 7. wallets - Cüzdanlar (Her hesap grubunun döviz bazlı cüzdanları)
    // ==========================================
    db.exec(`CREATE TABLE IF NOT EXISTS wallets (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        account_group_id INTEGER NOT NULL REFERENCES account_groups(id) ON DELETE CASCADE,
        currency TEXT NOT NULL DEFAULT 'TRY',
        opening_balance REAL DEFAULT 0,
        current_balance REAL DEFAULT 0,
        is_active INTEGER DEFAULT 1,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(account_group_id, currency)
    )`);

    // ==========================================
    // 8. transaction_types - İşlem türleri
    // ==========================================
    db.exec(`CREATE TABLE IF NOT EXISTS transaction_types (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        direction TEXT NOT NULL CHECK(direction IN ('gelir', 'gider')),
        is_active INTEGER DEFAULT 1
    )`);

    // ==========================================
    // 12. projects - Projeler ve Kampanyalar (transactions tablosundan önce oluşturulmalı)
    // ==========================================
    db.exec(`CREATE TABLE IF NOT EXISTS projects (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        description TEXT,
        budget REAL DEFAULT 0,
        collected_amount REAL DEFAULT 0,
        spent_amount REAL DEFAULT 0,
        currency TEXT DEFAULT 'TRY',
        is_campaign INTEGER DEFAULT 0,
        campaign_target REAL DEFAULT 0,
        status TEXT DEFAULT 'devam' CHECK(status IN ('devam', 'tamamlandi', 'askida', 'iptal')),
        start_date DATE,
        end_date DATE,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // ==========================================
    // 9. transactions - Finansal işlemler
    // ==========================================
    db.exec(`CREATE TABLE IF NOT EXISTS transactions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        wallet_id INTEGER NOT NULL REFERENCES wallets(id),
        direction TEXT NOT NULL CHECK(direction IN ('gelir', 'gider', 'virman_giden', 'virman_gelen')),
        amount REAL NOT NULL,
        transaction_type_id INTEGER REFERENCES transaction_types(id),
        contact_id INTEGER REFERENCES contacts(id),
        project_id INTEGER REFERENCES projects(id),
        description TEXT,
        receipt_no TEXT,
        exchange_rate REAL,
        linked_transaction_id INTEGER REFERENCES transactions(id),
        is_locked INTEGER DEFAULT 0,
        transaction_date DATE NOT NULL,
        created_by INTEGER REFERENCES users(id),
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // ==========================================
    // 10. employees - Personel
    // ==========================================
    db.exec(`CREATE TABLE IF NOT EXISTS employees (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        contact_id INTEGER REFERENCES contacts(id),
        position TEXT,
        department_id INTEGER REFERENCES departments(id),
        start_date DATE,
        contract_end_date DATE,
        monthly_salary REAL DEFAULT 0,
        salary_currency TEXT DEFAULT 'TRY',
        is_active INTEGER DEFAULT 1,
        notes TEXT,
        file_path TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    try {
        db.exec("ALTER TABLE employees ADD COLUMN file_path TEXT");
    } catch (e) {
        // Kolon zaten varsa yoksay
    }

    // ==========================================
    // 11. payrolls - Maaş bordroları
    // ==========================================
    db.exec(`CREATE TABLE IF NOT EXISTS payrolls (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        employee_id INTEGER NOT NULL REFERENCES employees(id),
        period TEXT NOT NULL,
        gross_amount REAL NOT NULL,
        currency TEXT NOT NULL,
        exchange_rate REAL,
        paid_amount REAL,
        paid_currency TEXT,
        paid_wallet_id INTEGER REFERENCES wallets(id),
        status TEXT DEFAULT 'tahakkuk' CHECK(status IN ('tahakkuk', 'odendi')),
        paid_at DATETIME,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // ==========================================
    // 13. households - Hane halkı bilgileri
    // ==========================================
    db.exec(`CREATE TABLE IF NOT EXISTS households (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        contact_id INTEGER NOT NULL REFERENCES contacts(id),
        monthly_income REAL DEFAULT 0,
        monthly_expense REAL DEFAULT 0,
        rent_expense REAL DEFAULT 0,
        utility_expense REAL DEFAULT 0,
        medical_expense REAL DEFAULT 0,
        other_income REAL DEFAULT 0,
        address TEXT,
        notes TEXT,
        survey_date DATE,
        surveyor_id INTEGER REFERENCES users(id),
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // ==========================================
    // 14. household_members - Hane üyeleri
    // ==========================================
    db.exec(`CREATE TABLE IF NOT EXISTS household_members (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        household_id INTEGER NOT NULL REFERENCES households(id) ON DELETE CASCADE,
        tc_no TEXT,
        name TEXT NOT NULL,
        relation TEXT,
        age INTEGER,
        education_level TEXT,
        is_employed INTEGER DEFAULT 0,
        notes TEXT
    )`);

    // ==========================================
    // 15. need_requests - İhtiyaç talepleri
    // ==========================================
    db.exec(`CREATE TABLE IF NOT EXISTS need_requests (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        household_id INTEGER REFERENCES households(id),
        contact_id INTEGER REFERENCES contacts(id),
        type TEXT NOT NULL CHECK(type IN ('ayni', 'nakdi')),
        item_description TEXT NOT NULL,
        quantity INTEGER DEFAULT 1,
        amount REAL DEFAULT 0,
        status TEXT DEFAULT 'bekliyor' CHECK(status IN ('bekliyor', 'onaylandi', 'karsilandi', 'reddedildi')),
        approved_by INTEGER REFERENCES users(id),
        delivered_at DATETIME,
        notes TEXT,
        created_by INTEGER REFERENCES users(id),
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // ==========================================
    // 16. warehouses - Depolar
    // ==========================================
    db.exec(`CREATE TABLE IF NOT EXISTS warehouses (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        location TEXT,
        is_active INTEGER DEFAULT 1,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // ==========================================
    // 17. stock_items - Stok kalemleri
    // ==========================================
    db.exec(`CREATE TABLE IF NOT EXISTS stock_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        category TEXT,
        warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
        quantity INTEGER DEFAULT 0,
        unit TEXT DEFAULT 'adet',
        unit_cost REAL DEFAULT 0,
        min_stock_level INTEGER DEFAULT 0,
        is_active INTEGER DEFAULT 1,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // ==========================================
    // 18. stock_movements - Stok hareketleri
    // ==========================================
    db.exec(`CREATE TABLE IF NOT EXISTS stock_movements (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        stock_item_id INTEGER NOT NULL REFERENCES stock_items(id),
        movement_type TEXT NOT NULL CHECK(movement_type IN ('giris', 'cikis')),
        quantity INTEGER NOT NULL,
        contact_id INTEGER REFERENCES contacts(id),
        need_request_id INTEGER REFERENCES need_requests(id),
        description TEXT,
        created_by INTEGER REFERENCES users(id),
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // ==========================================
    // 19. vehicles - Araçlar
    // ==========================================
    db.exec(`CREATE TABLE IF NOT EXISTS vehicles (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        plate_number TEXT NOT NULL UNIQUE,
        brand TEXT,
        model TEXT,
        year INTEGER,
        color TEXT,
        insurance_expiry DATE,
        inspection_date DATE,
        total_km INTEGER DEFAULT 0,
        fuel_type TEXT,
        assigned_to INTEGER REFERENCES employees(id),
        is_active INTEGER DEFAULT 1,
        notes TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // ==========================================
    // 20. lodgings - Lojmanlar / Gayrimenkuller
    // ==========================================
    db.exec(`CREATE TABLE IF NOT EXISTS lodgings (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        type TEXT DEFAULT 'lojman',
        address TEXT,
        monthly_rent REAL DEFAULT 0,
        rent_currency TEXT DEFAULT 'TRY',
        contract_start DATE,
        contract_end DATE,
        owner_contact_id INTEGER REFERENCES contacts(id),
        room_count INTEGER DEFAULT 0,
        is_active INTEGER DEFAULT 1,
        notes TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // ==========================================
    // 21. rooms - Odalar
    // ==========================================
    db.exec(`CREATE TABLE IF NOT EXISTS rooms (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        lodging_id INTEGER NOT NULL REFERENCES lodgings(id) ON DELETE CASCADE,
        room_number TEXT NOT NULL,
        bed_capacity INTEGER DEFAULT 1,
        has_bathroom INTEGER DEFAULT 0,
        has_ac INTEGER DEFAULT 0,
        is_active INTEGER DEFAULT 1,
        notes TEXT,
        UNIQUE(lodging_id, room_number)
    )`);

    // ==========================================
    // 22. reservations - Rezervasyonlar
    // ==========================================
    db.exec(`CREATE TABLE IF NOT EXISTS reservations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        room_id INTEGER NOT NULL REFERENCES rooms(id),
        guest_contact_id INTEGER REFERENCES contacts(id),
        guest_name TEXT,
        check_in DATE NOT NULL,
        check_out DATE NOT NULL,
        purpose TEXT,
        status TEXT DEFAULT 'aktif' CHECK(status IN ('aktif', 'tamamlandi', 'iptal')),
        created_by INTEGER REFERENCES users(id),
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // ==========================================
    // 23. assets - Demirbaşlar
    // ==========================================
    db.exec(`CREATE TABLE IF NOT EXISTS assets (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        category TEXT,
        barcode TEXT UNIQUE,
        is_countable INTEGER DEFAULT 0,
        quantity INTEGER DEFAULT 1,
        available_quantity INTEGER DEFAULT 1,
        status TEXT DEFAULT 'stokta' CHECK(status IN ('stokta', 'zimmetli', 'arizali', 'hurda')),
        location TEXT,
        purchase_date DATE,
        purchase_cost REAL,
        notes TEXT,
        is_active INTEGER DEFAULT 1,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // ==========================================
    // 24. asset_assignments - Demirbaş zimmetleri
    // ==========================================
    db.exec(`CREATE TABLE IF NOT EXISTS asset_assignments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        asset_id INTEGER NOT NULL REFERENCES assets(id),
        contact_id INTEGER NOT NULL REFERENCES contacts(id),
        assignment_date DATE NOT NULL,
        return_date DATE,
        condition_at_assignment TEXT,
        condition_at_return TEXT,
        notes TEXT,
        is_returned INTEGER DEFAULT 0,
        created_by INTEGER REFERENCES users(id),
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // ==========================================
    // 25. tasks - Görevler
    // ==========================================
    db.exec(`CREATE TABLE IF NOT EXISTS tasks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        project_id INTEGER REFERENCES projects(id),
        assigned_to INTEGER REFERENCES employees(id),
        title TEXT NOT NULL,
        description TEXT,
        status TEXT DEFAULT 'yeni' CHECK(status IN ('yeni', 'devam', 'onay_bekliyor', 'tamamlandi')),
        priority TEXT DEFAULT 'normal' CHECK(priority IN ('dusuk', 'normal', 'yuksek', 'acil')),
        due_date DATE,
        expense_amount REAL DEFAULT 0,
        expense_approved INTEGER DEFAULT 0,
        expense_wallet_id INTEGER REFERENCES wallets(id),
        created_by INTEGER REFERENCES users(id),
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // ==========================================
    // 26. calendar_events - Takvim etkinlikleri
    // ==========================================
    db.exec(`CREATE TABLE IF NOT EXISTS calendar_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL,
        description TEXT,
        module_type TEXT,
        module_id INTEGER,
        start_date DATETIME NOT NULL,
        end_date DATETIME,
        all_day INTEGER DEFAULT 0,
        color TEXT DEFAULT '#6366f1',
        url TEXT,
        created_by INTEGER REFERENCES users(id),
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // ==========================================
    // 27. scholarships - Burslar
    // ==========================================
    db.exec(`CREATE TABLE IF NOT EXISTS scholarships (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        student_contact_id INTEGER NOT NULL REFERENCES contacts(id),
        education_level TEXT,
        school_name TEXT,
        gpa REAL,
        monthly_amount REAL NOT NULL,
        currency TEXT DEFAULT 'TRY',
        status TEXT DEFAULT 'aktif' CHECK(status IN ('aktif', 'askida', 'tamamlandi')),
        start_date DATE,
        end_date DATE,
        notes TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // ==========================================
    // 28. scholarship_accruals - Burs tahakkukları
    // ==========================================
    db.exec(`CREATE TABLE IF NOT EXISTS scholarship_accruals (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        scholarship_id INTEGER NOT NULL REFERENCES scholarships(id),
        period TEXT NOT NULL,
        amount REAL NOT NULL,
        currency TEXT NOT NULL,
        status TEXT DEFAULT 'bekliyor' CHECK(status IN ('bekliyor', 'onaylandi', 'odendi')),
        paid_wallet_id INTEGER REFERENCES wallets(id),
        paid_at DATETIME,
        approved_by INTEGER REFERENCES users(id),
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // ==========================================
    // 29. sponsorships - Hamiler (Sponsor bağlantıları)
    // ==========================================
    db.exec(`CREATE TABLE IF NOT EXISTS sponsorships (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sponsor_contact_id INTEGER NOT NULL REFERENCES contacts(id),
        beneficiary_contact_id INTEGER REFERENCES contacts(id),
        scholarship_id INTEGER REFERENCES scholarships(id),
        project_id INTEGER REFERENCES projects(id),
        monthly_amount REAL NOT NULL,
        currency TEXT DEFAULT 'TRY',
        payment_day INTEGER DEFAULT 1,
        status TEXT DEFAULT 'aktif' CHECK(status IN ('aktif', 'askida', 'tamamlandi')),
        start_date DATE,
        end_date DATE,
        notes TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // ==========================================
    // 30. qurban_records - Kurban kayıtları
    // ==========================================
    db.exec(`CREATE TABLE IF NOT EXISTS qurban_records (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        donor_contact_id INTEGER NOT NULL REFERENCES contacts(id),
        project_id INTEGER REFERENCES projects(id),
        animal_type TEXT,
        share_count INTEGER DEFAULT 1,
        amount_per_share REAL,
        total_amount REAL,
        payment_status TEXT DEFAULT 'bekliyor' CHECK(payment_status IN ('bekliyor', 'odendi', 'kismen')),
        slaughter_location TEXT,
        slaughter_date DATE,
        is_delivered INTEGER DEFAULT 0,
        notes TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // ==========================================
    // 31. publications - Yayınlar (Dergi, Kitap, Bülten)
    // ==========================================
    db.exec(`CREATE TABLE IF NOT EXISTS publications (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL,
        type TEXT NOT NULL CHECK(type IN ('dergi', 'kitap', 'bulten')),
        issue_number TEXT,
        isbn TEXT,
        stock_quantity INTEGER DEFAULT 0,
        price REAL DEFAULT 0,
        currency TEXT DEFAULT 'TRY',
        publish_date DATE,
        is_active INTEGER DEFAULT 1,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // ==========================================
    // 32. subscriptions - Abonelikler
    // ==========================================
    db.exec(`CREATE TABLE IF NOT EXISTS subscriptions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        contact_id INTEGER NOT NULL REFERENCES contacts(id),
        publication_id INTEGER REFERENCES publications(id),
        subscription_type TEXT DEFAULT 'dergi',
        start_date DATE NOT NULL,
        end_date DATE,
        delivery_address TEXT,
        amount REAL DEFAULT 0,
        currency TEXT DEFAULT 'TRY',
        status TEXT DEFAULT 'aktif' CHECK(status IN ('aktif', 'iptal', 'sona_erdi')),
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // ==========================================
    // 33. settings - Sistem ayarları
    // ==========================================
    db.exec(`CREATE TABLE IF NOT EXISTS settings (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        key TEXT NOT NULL UNIQUE,
        value TEXT,
        category TEXT DEFAULT 'genel',
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // Varsayılan verileri yükle
    seedDefaults();
}

function seedDefaults() {
    const existingRoles = db.prepare('SELECT COUNT(*) as count FROM roles').get();
    if (existingRoles.count > 0) return;

    // ==========================================
    // Varsayılan Roller
    // ==========================================
    const insertRole = db.prepare('INSERT INTO roles (name, display_name, permissions) VALUES (?, ?, ?)');
    insertRole.run('admin', 'Yönetici', JSON.stringify({
        'user:manage': true, 'settings:manage': true, 'backup:manage': true,
        'finance:full': true, 'contacts:full': true, 'hr:full': true,
        'social:full': true, 'projects:full': true, 'logistics:full': true,
        'assets:full': true, 'tasks:full': true, 'reports:full': true,
        'publications:full': true, 'calendar:full': true
    }));
    insertRole.run('muhasebeci', 'Muhasebeci', JSON.stringify({
        'finance:full': true, 'contacts:read': true, 'contacts:write': true,
        'reports:full': true, 'hr:read': true
    }));
    insertRole.run('saha_gorevlisi', 'Saha Görevlisi', JSON.stringify({
        'tasks:view': true, 'tasks:settle': true,
        'social:full': true, 'contacts:read': true, 'contacts:write': true
    }));

    // ==========================================
    // Varsayılan Admin Kullanıcısı (Şifre: 123456)
    // ==========================================
    const hashedPassword = bcrypt.hashSync('123456', 10);
    db.prepare('INSERT INTO users (username, email, password_hash, full_name, role_id, is_active) VALUES (?, ?, ?, ?, ?, ?)')
        .run('admin', 'admin@iyilikteyiz.org', hashedPassword, 'Sistem Yöneticisi', 1, 1);

    // ==========================================
    // Varsayılan Departmanlar
    // ==========================================
    const insertDept = db.prepare('INSERT INTO departments (name, description) VALUES (?, ?)');
    insertDept.run('İdari İşler', 'Genel idari ve yönetim birimi');
    insertDept.run('İnsan Kaynakları', 'Personel ve özlük işleri');
    insertDept.run('İnsani Yardım', 'Sosyal yardım operasyonları');
    insertDept.run('Finans', 'Mali işler ve muhasebe');
    insertDept.run('Lojistik', 'Araç, depo ve gayrimenkul yönetimi');
    insertDept.run('Eğitim', 'Burs ve eğitim programları');

    // ==========================================
    // Varsayılan İşlem Türleri
    // ==========================================
    const insertTxType = db.prepare('INSERT INTO transaction_types (name, direction) VALUES (?, ?)');
    insertTxType.run('Bağış', 'gelir');
    insertTxType.run('Zekat', 'gelir');
    insertTxType.run('Sadaka', 'gelir');
    insertTxType.run('Fitre', 'gelir');
    insertTxType.run('Kurban Bağışı', 'gelir');
    insertTxType.run('Sponsorluk Ödemesi', 'gelir');
    insertTxType.run('Abonelik Geliri', 'gelir');
    insertTxType.run('Yayın Satışı', 'gelir');
    insertTxType.run('Diğer Gelir', 'gelir');
    insertTxType.run('Gıda Yardımı', 'gider');
    insertTxType.run('Nakdi Yardım', 'gider');
    insertTxType.run('Kira', 'gider');
    insertTxType.run('Fatura', 'gider');
    insertTxType.run('Maaş Ödemesi', 'gider');
    insertTxType.run('Burs Ödemesi', 'gider');
    insertTxType.run('Proje Gideri', 'gider');
    insertTxType.run('Yakıt', 'gider');
    insertTxType.run('Bakım/Onarım', 'gider');
    insertTxType.run('Diğer Gider', 'gider');

    // ==========================================
    // Varsayılan Ayarlar
    // ==========================================
    const insertSetting = db.prepare('INSERT INTO settings (key, value, category) VALUES (?, ?, ?)');
    insertSetting.run('vakif_adi', 'İyilikteyiz', 'genel');
    insertSetting.run('vakif_slogan', 'İyilikteyiz Vakfı ERP Sistemi', 'genel');
    insertSetting.run('varsayilan_para_birimi', 'TRY', 'finans');
    insertSetting.run('vakif_adresi', 'Hacettepe Mahallesi Cevizaltı Sokak No:24 Altındağ-Ankara', 'genel');
    insertSetting.run('vakif_telefon', '+90 538 212 68 81', 'genel');
    insertSetting.run('vakif_email', 'bilgi@iyilikteyiz.org', 'genel');
    insertSetting.run('smtp_host', '', 'email');
    insertSetting.run('smtp_port', '587', 'email');
    insertSetting.run('smtp_email', '', 'email');
    insertSetting.run('smtp_password', '', 'email');
    insertSetting.run('smtp_ssl', '1', 'email');

    // ==========================================
    // Varsayılan Depo
    // ==========================================
    db.prepare('INSERT INTO warehouses (name, location) VALUES (?, ?)').run('Ana Depo', 'Merkez');

    // ==========================================
    // Demo Veriler - Cariler
    // ==========================================
    const insertContact = db.prepare('INSERT INTO contacts (type, name, phone, city, country, is_zakat_eligible, is_active) VALUES (?, ?, ?, ?, ?, ?, ?)');
    insertContact.run('bireysel', 'Ahmet Yılmaz', '0532 111 2233', 'İstanbul', 'Türkiye', 1, 1);
    insertContact.run('bireysel', 'Fatma Kaya', '0533 222 3344', 'Ankara', 'Türkiye', 1, 1);
    insertContact.run('kurumsal', 'Hilal Gıda A.Ş.', '0212 333 4455', 'İstanbul', 'Türkiye', 0, 1);

    // Demo Cari Rolleri
    db.prepare('INSERT INTO contact_roles (contact_id, role) VALUES (?, ?)').run(1, 'bagisci');
    db.prepare('INSERT INTO contact_roles (contact_id, role) VALUES (?, ?)').run(2, 'ihtiyac_sahibi');
    db.prepare('INSERT INTO contact_roles (contact_id, role) VALUES (?, ?)').run(3, 'tedarikci');

    // ==========================================
    // Demo Veriler - Projeler
    // ==========================================
    const insertProject = db.prepare('INSERT INTO projects (name, description, budget, collected_amount, spent_amount, currency, is_campaign, campaign_target, status, start_date, end_date) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    insertProject.run('Somali Su Kuyusu', 'Somali kırsalında temiz su kuyusu açma projesi', 50000, 35000, 12000, 'USD', 1, 50000, 'devam', '2026-01-01', '2026-12-31');
    insertProject.run('Gana Yetimhane', 'Gana Accra yetimhane inşaat projesi', 120000, 80000, 45000, 'USD', 1, 120000, 'devam', '2026-03-01', '2027-03-01');
    insertProject.run('Ramazan Gıda Kolisi', 'Yurt içi ramazan gıda kolisi dağıtımı', 200000, 180000, 175000, 'TRY', 0, 0, 'devam', '2026-02-15', '2026-04-15');

    // ==========================================
    // Demo Veriler - Personel
    // ==========================================
    const insertEmployee = db.prepare('INSERT INTO employees (contact_id, position, department_id, start_date, contract_end_date, monthly_salary, salary_currency, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    insertEmployee.run(1, 'Saha Koordinatörü', 3, '2025-06-01', '2026-12-31', 3000, 'USD', 1);

    // ==========================================
    // Demo Veriler - Hesap Grupları ve Cüzdanlar
    // ==========================================
    db.prepare('INSERT INTO account_groups (name, group_type, fund_type, description) VALUES (?, ?, ?, ?)').run('Genel Kasa', 'fiziksel', 'genel', 'Vakıf genel merkez kasası');
    db.prepare('INSERT INTO account_groups (name, group_type, fund_type, description) VALUES (?, ?, ?, ?)').run('Zekat Kasası', 'fiziksel', 'zekat', 'Zekat bağışları kasası');

    db.prepare('INSERT INTO wallets (account_group_id, currency, opening_balance, current_balance) VALUES (?, ?, ?, ?)').run(1, 'TRY', 500000, 485000);
    db.prepare('INSERT INTO wallets (account_group_id, currency, opening_balance, current_balance) VALUES (?, ?, ?, ?)').run(1, 'USD', 25000, 22500);
    db.prepare('INSERT INTO wallets (account_group_id, currency, opening_balance, current_balance) VALUES (?, ?, ?, ?)').run(2, 'TRY', 150000, 142000);

    // ==========================================
    // Demo Veriler - İhtiyaç Talepleri
    // ==========================================
    db.prepare('INSERT INTO need_requests (contact_id, type, item_description, quantity, amount, status) VALUES (?, ?, ?, ?, ?, ?)').run(2, 'ayni', 'Gıda Kolisi', 2, 0, 'bekliyor');
    db.prepare('INSERT INTO need_requests (contact_id, type, item_description, quantity, amount, status) VALUES (?, ?, ?, ?, ?, ?)').run(2, 'nakdi', 'Kira Yardımı', 1, 5000, 'bekliyor');

    // ==========================================
    // Demo Veriler - Araçlar
    // ==========================================
    db.prepare('INSERT INTO vehicles (plate_number, brand, model, year, insurance_expiry, inspection_date, total_km, fuel_type) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run('34 VEF 2026', 'Ford', 'Transit', 2024, '2026-07-05', '2026-07-15', 45000, 'Dizel');
}

module.exports = { db, initializeDatabase };
