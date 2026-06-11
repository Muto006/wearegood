// ============================================
// İyilikteyiz Client-Side Application
// ============================================

document.addEventListener('DOMContentLoaded', function () {
    // Sidebar toggle for mobile
    initSidebar();

    // Initialize tooltips
    initTooltips();

    // Animate counters on dashboard
    animateCounters();

    // Auto-dismiss alerts
    autoDismissAlerts();

    // Active menu highlighting
    highlightActiveMenu();

    // Restore sidebar scroll position
    initSidebarScroll();
});

function initSidebarScroll() {
    const sidebarMenu = document.querySelector('.sidebar-menu');
    if (sidebarMenu) {
        const savedScrollTop = localStorage.getItem('sidebar-scroll-top');
        if (savedScrollTop) {
            sidebarMenu.scrollTop = parseInt(savedScrollTop, 10);
        }
        sidebarMenu.addEventListener('scroll', function () {
            localStorage.setItem('sidebar-scroll-top', sidebarMenu.scrollTop);
        });
    }
}

function initSidebar() {
    const toggleBtn = document.getElementById('sidebarToggle');
    const sidebar = document.getElementById('sidebar');
    const overlay = document.getElementById('sidebarOverlay');

    if (toggleBtn && sidebar) {
        toggleBtn.addEventListener('click', () => {
            sidebar.classList.toggle('active');
            if (overlay) overlay.classList.toggle('active');
        });
        if (overlay) {
            overlay.addEventListener('click', () => {
                sidebar.classList.remove('active');
                overlay.classList.remove('active');
            });
        }
    }

    // Collapsible menu sections
    document.querySelectorAll('.sidebar-menu-header').forEach(header => {
        header.addEventListener('click', () => {
            const target = document.querySelector(header.dataset.target);
            if (target) {
                target.classList.toggle('collapsed');
                header.classList.toggle('collapsed');
            }
        });
    });
}

function initTooltips() {
    const tooltipTriggerList = document.querySelectorAll('[data-bs-toggle="tooltip"]');
    tooltipTriggerList.forEach(el => new bootstrap.Tooltip(el));
}

function animateCounters() {
    document.querySelectorAll('[data-counter]').forEach(el => {
        const target = parseInt(el.dataset.counter);
        const duration = 1500;
        const start = 0;
        const startTime = performance.now();

        function update(currentTime) {
            const elapsed = currentTime - startTime;
            const progress = Math.min(elapsed / duration, 1);
            // Ease out cubic
            const eased = 1 - Math.pow(1 - progress, 3);
            const current = Math.floor(start + (target - start) * eased);
            el.textContent = current.toLocaleString('tr-TR');
            if (progress < 1) requestAnimationFrame(update);
        }
        requestAnimationFrame(update);
    });
}

function autoDismissAlerts() {
    document.querySelectorAll('.alert-auto-dismiss').forEach(alert => {
        setTimeout(() => {
            alert.classList.add('fade-out');
            setTimeout(() => alert.remove(), 500);
        }, 5000);
    });
}

function highlightActiveMenu() {
    const currentPath = window.location.pathname;
    document.querySelectorAll('.sidebar-link').forEach(link => {
        const href = link.getAttribute('href');
        if (href === currentPath || (href !== '/' && currentPath.startsWith(href))) {
            link.classList.add('active');
            // Expand parent section if collapsed
            const parentSection = link.closest('.sidebar-menu-section');
            if (parentSection) parentSection.classList.remove('collapsed');
        }
    });
}

// Confirm delete actions
function confirmDelete(message) {
    return confirm(message || 'Bu kaydı silmek istediğinizden emin misiniz?');
}

// Format number as Turkish currency
function formatCurrency(amount, currency) {
    currency = currency || 'TRY';
    const symbols = { 'TRY': '₺', 'USD': '$', 'EUR': '€', 'GBP': '£' };
    const formatted = Number(amount).toLocaleString('tr-TR', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    });
    return (symbols[currency] || currency) + ' ' + formatted;
}

// Toast notification
function showToast(message, type) {
    type = type || 'info';
    const toastContainer = document.getElementById('toastContainer') || createToastContainer();
    const toast = document.createElement('div');
    toast.className = 'toast-notification toast-' + type;

    var iconName = 'info-circle';
    if (type === 'success') iconName = 'check-circle';
    else if (type === 'danger') iconName = 'x-circle';
    else if (type === 'warning') iconName = 'exclamation-triangle';

    toast.innerHTML =
        '<div class="toast-content">' +
        '<i class="bi bi-' + iconName + '"></i>' +
        '<span>' + message + '</span>' +
        '</div>';

    toastContainer.appendChild(toast);
    setTimeout(function () { toast.classList.add('show'); }, 10);
    setTimeout(function () {
        toast.classList.remove('show');
        setTimeout(function () { toast.remove(); }, 300);
    }, 3000);
}

function createToastContainer() {
    const container = document.createElement('div');
    container.id = 'toastContainer';
    container.className = 'toast-container';
    document.body.appendChild(container);
    return container;
}
