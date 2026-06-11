// Para formatı (Türkçe)
function formatMoney(amount, currency = 'TRY') {
    if (amount == null || isNaN(amount)) return '0,00';
    const formatted = Number(amount).toLocaleString('tr-TR', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    });
    const symbols = { 'TRY': '₺', 'USD': '$', 'EUR': '€', 'GBP': '£' };
    return `${symbols[currency] || currency} ${formatted}`;
}

// Tarih formatı (Türkçe)
function formatDate(dateStr) {
    if (!dateStr) return '-';
    const date = new Date(dateStr);
    return date.toLocaleDateString('tr-TR', {
        day: '2-digit', month: '2-digit', year: 'numeric'
    });
}

// Tarih farkı (gün)
function daysDiff(dateStr) {
    if (!dateStr) return null;
    const target = new Date(dateStr);
    const now = new Date();
    const diff = Math.ceil((target - now) / (1000 * 60 * 60 * 24));
    return diff;
}

// Durum badge renkleri
function statusBadge(status) {
    const badges = {
        'devam': '<span class="badge bg-primary">Devam Ediyor</span>',
        'tamamlandi': '<span class="badge bg-success">Tamamlandı</span>',
        'askida': '<span class="badge bg-warning text-dark">Askıda</span>',
        'iptal': '<span class="badge bg-danger">İptal</span>',
        'bekliyor': '<span class="badge bg-warning text-dark">Bekliyor</span>',
        'onaylandi': '<span class="badge bg-info">Onaylandı</span>',
        'karsilandi': '<span class="badge bg-success">Karşılandı</span>',
        'reddedildi': '<span class="badge bg-danger">Reddedildi</span>',
        'aktif': '<span class="badge bg-success">Aktif</span>',
        'pasif': '<span class="badge bg-secondary">Pasif</span>',
        'tahakkuk': '<span class="badge bg-warning text-dark">Tahakkuk</span>',
        'odendi': '<span class="badge bg-success">Ödendi</span>',
        'yeni': '<span class="badge bg-info">Yeni</span>',
        'onay_bekliyor': '<span class="badge bg-warning text-dark">Onay Bekliyor</span>',
        'stokta': '<span class="badge bg-success">Stokta</span>',
        'zimmetli': '<span class="badge bg-primary">Zimmetli</span>',
        'arizali': '<span class="badge bg-danger">Arızalı</span>',
        'hurda': '<span class="badge bg-secondary">Hurda</span>'
    };
    return badges[status] || `<span class="badge bg-secondary">${status}</span>`;
}

module.exports = { formatMoney, formatDate, daysDiff, statusBadge };
