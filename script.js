// ==========================================
// 1. FIREBASE CONFIGURATION (তোমার Config এখানে বসাও)
// ==========================================
const firebaseConfig = {
  apiKey: "AIzaSyCxHZs8ZjGqtqGzSgHVeLKnr7pR2AqDNWU",
  authDomain: "financev2-a974b.firebaseapp.com",
  projectId: "financev2-a974b",
  storageBucket: "financev2-a974b.firebasestorage.app",
  messagingSenderId: "620549897050",
  appId: "1:620549897050:web:e6e37aa998cf66c72a9163",
  measurementId: "G-KRTHBD8MN7"
};

// Initialize Firebase & Firestore
firebase.initializeApp(firebaseConfig);
const db = firebase.firestore();

// Enable Offline Support (ইন্টারনেট না থাকলেও ডাটা সেভ থাকবে)
db.enablePersistence().catch(err => {
  console.log("Offline persistence notice:", err.code);
});

// ==========================================
// 2. GLOBAL APP STATE
// ==========================================
let currentPin = "";
let appConfig = { pin: "123456", currency: "৳", monthlyBudget: 15000 };
let accountsList = [];      // All Active Accounts from Firebase
let categoriesList = [];    // All Active Categories from Firebase
let allTransactions = [];   // All Raw Transactions (Including Transfer In & Out)
let budgetsMap = {};        // { "2026-11": 15000 }

let analyticsOffset = 0;
let dashMonthOffset = 0;
let currentTx = null;
let isBalanceHidden = localStorage.getItem('hideBalance') === 'true';
let rawTotalBalance = 0;

// Default Dark Mode
let savedTheme = localStorage.getItem('theme');
if (savedTheme === 'dark' || !savedTheme) {
  document.body.classList.add('dark-mode');
}

// Load Google Charts
window.onload = function() {
  if (typeof google !== 'undefined' && google.charts) {
    google.charts.load('current', { 'packages': ['corechart'] });
    google.charts.setOnLoadCallback(() => {
      window.addEventListener('resize', () => {
        if (!document.getElementById('view-analytics').classList.contains('hidden') && window.currentAnalyticsData) {
          drawCharts(window.currentAnalyticsData);
        }
      });
    });
  }
  // অ্যাপ ওপেন হলেই ডিফল্ট ডাটাবেস চেক করবে
  initDatabaseIfEmpty();
};

// ==========================================
// 3. AUTO DATABASE SETUP (প্রথমবার রান করলে অটোমেটিক সেটআপ হবে)
// ==========================================
async function initDatabaseIfEmpty() {
  try {
    const configDoc = await db.collection('settings').doc('config').get();
    if (!configDoc.exists) {
      // Default Settings
      await db.collection('settings').doc('config').set({
        pin: "123456",
        currency: "৳",
        monthlyBudget: 15000
      });

      // Default Accounts
      const defaultAccs = [
        { id: "ACC_1", name: "Cash", type: "Cash", openingBalance: 0, status: "Active" },
        { id: "ACC_2", name: "Islami Bank", type: "Bank", openingBalance: 0, status: "Active" },
        { id: "ACC_3", name: "bKash", type: "Mobile Wallet", openingBalance: 0, status: "Active" }
      ];
      for (let acc of defaultAccs) {
        await db.collection('accounts').doc(acc.id).set(acc);
      }

      // Default Categories
      const defaultCats = [
        { id: "CAT_1", name: "Food", type: "Expense", icon: "🍔", status: "Active" },
        { id: "CAT_2", name: "Transport", type: "Expense", icon: "🚕", status: "Active" },
        { id: "CAT_3", name: "Salary", type: "Income", icon: "💰", status: "Active" }
      ];
      for (let cat of defaultCats) {
        await db.collection('categories').doc(cat.id).set(cat);
      }
      console.log("Firebase Default Database Initialized!");
    } else {
      appConfig = configDoc.data();
    }
  } catch (err) {
    console.error("Init DB Error:", err);
  }
}

// ==========================================
// 4. LOAD ALL DATA FROM FIREBASE
// ==========================================
async function syncAllData() {
  toggleLoader(true);
  try {
    const [configSnap, accSnap, catSnap, txSnap, budgetSnap] = await Promise.all([
      db.collection('settings').doc('config').get(),
      db.collection('accounts').where('status', '==', 'Active').get(),
      db.collection('categories').where('status', '==', 'Active').get(),
      db.collection('transactions').orderBy('date', 'desc').get(),
      db.collection('budgets').get()
    ]);

    if (configSnap.exists) appConfig = configSnap.data();

    accountsList = accSnap.docs.map(d => ({ id: d.id, ...d.data() }));
    categoriesList = catSnap.docs.map(d => ({ id: d.id, ...d.data() }));

    // Sort transactions by date desc, then time/timestamp desc
    allTransactions = txSnap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => {
      if (b.date !== a.date) return b.date.localeCompare(a.date);
      if (b.time !== a.time) return (b.time || "").localeCompare(a.time || "");
      return (b.timestamp || 0) - (a.timestamp || 0);
    });

    budgetsMap = {};
    budgetSnap.docs.forEach(d => {
      budgetsMap[d.id] = parseFloat(d.data().budget) || 0;
    });

    populateFilterDropdowns();
    renderDashboard();
    if (!document.getElementById('view-transactions').classList.contains('hidden')) filterTransactions();
    if (!document.getElementById('view-analytics').classList.contains('hidden')) loadAnalytics();

  } catch (err) {
    console.error("Sync Error:", err);
    showToast("Error loading data from Firebase");
  }
  toggleLoader(false);
}

// ==========================================
// 5. UTILS & HELPERS
// ==========================================
function showToast(msg) {
  const t = document.getElementById('toast');
  t.innerText = msg;
  t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 3000);
}
function toggleLoader(show) {
  document.getElementById('loader').classList.toggle('hidden', !show);
}
function closeModal(id) {
  document.getElementById(id).classList.remove('active');
}
function escapeHTML(str) {
  if (!str) return '';
  return str.toString().replace(/[&<>'"]/g, tag => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[tag] || tag));
}
function formatMoney(amount) {
  const curr = appConfig.currency || "৳";
  return `${curr} ${parseFloat(amount || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
function formatTime12h(time24) {
  if (!time24) return "";
  if (time24.includes("AM") || time24.includes("PM")) return time24;
  let [h, m] = time24.split(':');
  h = parseInt(h);
  let ampm = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${h.toString().padStart(2, '0')}:${m} ${ampm}`;
}
function getAccountName(accId) {
  const found = accountsList.find(a => a.id === accId);
  return found ? found.name : accId;
}
function getMonthlyBudget(yearMonthStr) {
  if (budgetsMap[yearMonthStr] !== undefined) return budgetsMap[yearMonthStr];
  return parseFloat(appConfig.monthlyBudget) || 0;
}
function getLocalDateStr(dateObj = new Date()) {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, '0');
  const d = String(dateObj.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

// ==========================================
// 6. PIN AUTHENTICATION
// ==========================================
function enterPin(num) {
  if (currentPin.length < 6) {
    currentPin += num;
    updatePinUI();
    if (currentPin.length === 6) validatePin();
  }
}
function clearPin() { currentPin = ""; updatePinUI(); }
function backspacePin() { currentPin = currentPin.slice(0, -1); updatePinUI(); }
function updatePinUI() {
  document.querySelectorAll('.dot').forEach((d, i) => d.classList.toggle('filled', i < currentPin.length));
}

async function validatePin() {
  toggleLoader(true);
  try {
    const configDoc = await db.collection('settings').doc('config').get();
    if (configDoc.exists) appConfig = configDoc.data();
  } catch (e) { console.log("Using cached PIN"); }
  toggleLoader(false);

  if (currentPin === String(appConfig.pin)) {
    document.getElementById('pin-screen').classList.remove('active');
    document.getElementById('app-shell').classList.remove('hidden');
    document.getElementById('app-shell').classList.add('active');
    syncAllData();
  } else {
    showToast("Incorrect PIN");
    clearPin();
  }
}

// ==========================================
// 7. DASHBOARD ENGINE
// ==========================================
function toggleBalanceMask() {
  isBalanceHidden = !isBalanceHidden;
  localStorage.setItem('hideBalance', isBalanceHidden);
  updateBalanceDisplay();
}

function updateBalanceDisplay() {
  const el = document.getElementById('dash-total-balance');
  const eye = document.getElementById('eye-icon');
  if (isBalanceHidden) {
    el.innerText = '৳ ••••••';
    eye.innerHTML = '<path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"></path><line x1="1" y1="1" x2="23" y2="23"></line>';
  } else {
    el.innerText = formatMoney(rawTotalBalance);
    eye.innerHTML = '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle>';
  }
}

function getTxIcon(type, categoryStr) {
  if (type.includes('Transfer')) return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="16 3 21 3 21 8"></polyline><line x1="4" y1="20" x2="21" y2="3"></line><polyline points="21 16 21 21 16 21"></polyline><line x1="15" y1="15" x2="21" y2="21"></line><line x1="4" y1="4" x2="9" y2="9"></line></svg>`;
  
  const foundCat = categoriesList.find(c => c.name === categoryStr);
  if (foundCat && foundCat.icon) return foundCat.icon;

  if (type === 'Income') return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="19" x2="12" y2="5"></line><polyline points="5 12 12 5 19 12"></polyline></svg>`;
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="5" width="20" height="14" rx="2" ry="2"></rect><line x1="2" y1="10" x2="22" y2="10"></line></svg>`;
}

function changeDashMonth(step) {
  dashMonthOffset += step;
  renderDashboard();
}

function renderDashboard() {
  const now = new Date();
  const hr = now.getHours();
  document.getElementById('greeting').innerText = hr < 12 ? 'Good morning' : (hr < 18 ? 'Good afternoon' : 'Good evening');
  document.getElementById('current-date').innerText = now.toLocaleDateString('en-GB', { weekday: 'long', month: 'short', day: 'numeric' });

  // Target Month Calculation
  let targetDate = new Date(now.getFullYear(), now.getMonth() + dashMonthOffset, 1);
  let targetMonthStr = `${targetDate.getFullYear()}-${String(targetDate.getMonth() + 1).padStart(2, '0')}`;
  let todayStr = getLocalDateStr(now);

  document.getElementById('dash-month-label').innerText = `${targetDate.toLocaleString('default', { month: 'long' })}, ${targetDate.getFullYear()}`;

  // Account Balances Calculation
  let accMap = {};
  accountsList.forEach(a => {
    accMap[a.id] = { id: a.id, name: a.name, balance: parseFloat(a.openingBalance) || 0 };
  });

  let thisMonthIncome = 0, thisMonthExpense = 0, todayExpense = 0;
  let recentTx = [];

  allTransactions.forEach(tx => {
    const amt = parseFloat(tx.amount) || 0;
    if (accMap[tx.accountId]) {
      if (tx.type === 'Income' || tx.type === 'Transfer In') accMap[tx.accountId].balance += amt;
      else if (tx.type === 'Expense' || tx.type === 'Transfer Out') accMap[tx.accountId].balance -= amt;
    }

    const txMonth = (tx.date || "").substring(0, 7);
    if (tx.type === 'Income' && txMonth === targetMonthStr) thisMonthIncome += amt;
    if (tx.type === 'Expense' && txMonth === targetMonthStr) thisMonthExpense += amt;
    if (tx.type === 'Expense' && tx.date === todayStr) todayExpense += amt;

    if (recentTx.length < 10 && tx.type !== 'Transfer In') {
      recentTx.push(tx);
    }
  });

  rawTotalBalance = Object.values(accMap).reduce((sum, a) => sum + a.balance, 0);
  updateBalanceDisplay();

  document.getElementById('dash-today-exp').innerText = formatMoney(todayExpense);
  document.getElementById('dash-month-inc').innerText = formatMoney(thisMonthIncome);
  document.getElementById('dash-month-exp').innerText = formatMoney(thisMonthExpense);

  let sav = thisMonthIncome - thisMonthExpense;
  let rate = thisMonthIncome > 0 ? ((sav / thisMonthIncome) * 100).toFixed(1) + "%" : "0%";
  document.getElementById('dash-month-sav').innerText = formatMoney(sav);
  document.getElementById('dash-month-rate').innerText = rate;

  // Budget Progress
  let budget = getMonthlyBudget(targetMonthStr);
  let pct = budget > 0 ? Math.min((thisMonthExpense / budget) * 100, 100) : 0;
  let realPct = budget > 0 ? ((thisMonthExpense / budget) * 100).toFixed(1) : 0;

  const bText = document.getElementById('dash-budget-text');
  const bBar = document.getElementById('dash-budget-bar');
  if (thisMonthExpense > budget && budget > 0) {
    bBar.classList.add('over');
    bText.innerHTML = `<span class="text-red">Budget Exceeded!</span>`;
  } else {
    bBar.classList.remove('over');
    bText.innerHTML = `Budget: ${realPct}% used`;
  }
  bBar.style.width = pct + "%";
  document.getElementById('dash-budget-amount').innerText = `৳${thisMonthExpense.toLocaleString()} / ৳${budget.toLocaleString()}`;

  // Render Accounts
  document.getElementById('account-list').innerHTML = Object.values(accMap).map(a => `
    <div class="account-card">
      <small>${escapeHTML(a.name)}</small>
      <h3>${formatMoney(a.balance)}</h3>
    </div>`).join('');

  // Render Recent Transactions
  document.getElementById('recent-transactions').innerHTML = recentTx.length ? recentTx.map(tx => renderTxCard(tx)).join('')
    : '<div style="text-align:center; padding:30px; color:var(--text-muted);">No transactions yet. Tap + to add!</div>';
}

function renderTxCard(tx, showDescAsSub = false) {
  let isIncome = tx.type === 'Income';
  let isTrf = tx.type.includes('Transfer');
  let colorClass = isIncome ? 'text-green' : (isTrf ? 'text-muted' : 'text-main');
  let prefix = isIncome ? '+' : (isTrf ? '' : '-');
  let accName = getAccountName(tx.accountId);
  let subLeft = showDescAsSub ? (tx.desc || tx.type) : `${accName} • ${formatTime12h(tx.time)}`;
  let subRight = showDescAsSub ? `${accName} • ${tx.date}` : tx.date;

  return `
  <div class="tx-item" onclick="viewDetails('${tx.id}')">
    <div class="tx-left">
      <div class="tx-icon-wrapper ${isIncome ? 'text-green' : (isTrf ? 'text-muted' : 'text-red')}">${getTxIcon(tx.type, tx.category)}</div>
      <div class="tx-details">
        <h4>${escapeHTML(isTrf ? 'Transfer' : tx.category)}</h4>
        <p>${escapeHTML(subLeft)}</p>
      </div>
    </div>
    <div class="tx-right">
      <h4 class="${colorClass}">${prefix}${formatMoney(tx.amount)}</h4>
      <p>${escapeHTML(subRight)}</p>
    </div>
  </div>`;
}

// ==========================================
// 8. ADD / EDIT / DELETE TRANSACTION
// ==========================================
function populateFilterDropdowns() {
  document.getElementById('filter-acc').innerHTML = '<option value="All">All Accounts</option>' +
    accountsList.map(a => `<option value="${a.id}">${escapeHTML(a.name)}</option>`).join('');
  document.getElementById('filter-cat').innerHTML = '<option value="All">All Categories</option>' +
    categoriesList.map(c => `<option value="${c.name}">${c.icon} ${escapeHTML(c.name)}</option>`).join('');
}

function openAddModal(defaultType = 'Expense') {
  document.getElementById('form-modal-title').innerText = "Add Transaction";
  document.getElementById('tx-id').value = "";
  document.getElementById('tx-form').reset();

  let now = new Date();
  document.getElementById('tx-date').value = getLocalDateStr(now);
  document.getElementById('tx-time').value = now.toTimeString().substring(0, 5);

  document.querySelectorAll('.tx-tab').forEach(t => t.classList.remove('disabled'));
  document.getElementById('add-modal').classList.add('active');
  switchTxTab(defaultType);
}

function closeAddModal() {
  document.getElementById('add-modal').classList.remove('active');
}

function switchTxTab(type) {
  document.getElementById('tx-type').value = type;
  document.querySelectorAll('.tx-tab').forEach(t => t.classList.toggle('active', t.innerText === type));

  const isTrf = type === 'Transfer';
  document.getElementById('cat-group').classList.toggle('hidden', isTrf);
  document.getElementById('to-acc-group').classList.toggle('hidden', !isTrf);
  document.getElementById('acc-label').innerText = isTrf ? "From Account" : "Account";

  const accOptions = accountsList.map(a => `<option value="${a.id}">${escapeHTML(a.name)}</option>`).join('');
  document.getElementById('tx-account').innerHTML = accOptions;

  if (isTrf) {
    document.getElementById('tx-to-account').innerHTML = accOptions;
    document.getElementById('tx-category').removeAttribute('required');
    document.getElementById('tx-to-account').setAttribute('required', 'true');
  } else {
    const filteredCats = categoriesList.filter(c => c.type === type);
    document.getElementById('tx-category').innerHTML = filteredCats.map(c => `<option value="${c.name}">${c.icon} ${escapeHTML(c.name)}</option>`).join('');
    document.getElementById('tx-to-account').removeAttribute('required');
    document.getElementById('tx-category').setAttribute('required', 'true');
  }
}

async function submitTransaction(e) {
  e.preventDefault();
  const btn = document.getElementById('btn-save-tx');
  btn.disabled = true;
  btn.innerText = "Saving...";

  const id = document.getElementById('tx-id').value;
  const type = document.getElementById('tx-type').value;
  const amount = parseFloat(document.getElementById('tx-amount').value);
  const desc = document.getElementById('tx-desc').value.trim();
  const date = document.getElementById('tx-date').value;
  const time = document.getElementById('tx-time').value;

  if (amount <= 0 || isNaN(amount)) {
    showToast("Invalid amount");
    btn.disabled = false; btn.innerText = "Save Transaction";
    return;
  }

  try {
    toggleLoader(true);
    const nowTs = Date.now();

    if (type === 'Transfer') {
      const fromAcc = document.getElementById('tx-account').value;
      const toAcc = document.getElementById('tx-to-account').value;
      if (fromAcc === toAcc) {
        showToast("Same account transfer not allowed");
        toggleLoader(false); btn.disabled = false; btn.innerText = "Save Transaction";
        return;
      }

      if (id) {
        // Edit existing transfer pair
        const linkedId = currentTx.linkedId;
        const pairSnap = await db.collection('transactions').where('linkedId', '==', linkedId).get();
        const batch = db.batch();
        pairSnap.forEach(doc => {
          const data = doc.data();
          batch.update(doc.ref, {
            date, time, desc, amount,
            accountId: data.type === 'Transfer Out' ? fromAcc : toAcc
          });
        });
        await batch.commit();
        showToast("Transfer updated");
      } else {
        // Create new transfer pair
        const trfId = "TRF_" + nowTs;
        const batch = db.batch();
        const outRef = db.collection('transactions').doc("TX_" + nowTs + "_OUT");
        const inRef = db.collection('transactions').doc("TX_" + nowTs + "_IN");

        batch.set(outRef, { timestamp: nowTs, date, time, type: "Transfer Out", category: "Transfer", desc, amount, accountId: fromAcc, linkedId: trfId });
        batch.set(inRef, { timestamp: nowTs, date, time, type: "Transfer In", category: "Transfer", desc, amount, accountId: toAcc, linkedId: trfId });
        await batch.commit();
        showToast("Transfer saved");
      }
    } else {
      const category = document.getElementById('tx-category').value;
      const accountId = document.getElementById('tx-account').value;

      if (id) {
        await db.collection('transactions').doc(id).update({ date, time, category, desc, amount, accountId });
        showToast("Transaction updated");
      } else {
        await db.collection('transactions').doc("TX_" + nowTs).set({
          timestamp: nowTs, date, time, type, category, desc, amount, accountId, linkedId: ""
        });
        showToast("Transaction saved");
      }
    }

    closeAddModal();
    await syncAllData();
  } catch (err) {
    console.error(err);
    showToast("Failed to save transaction");
  }
  toggleLoader(false);
  btn.disabled = false;
  btn.innerText = "Save Transaction";
}

// --- DETAILS, EDIT & DELETE ---
function viewDetails(txId) {
  const tx = allTransactions.find(t => t.id === txId);
  if (!tx) return;
  currentTx = tx;

  let isIncome = tx.type === 'Income';
  let isTrf = tx.type.includes('Transfer');
  let typeColor = isIncome ? 'text-green' : (isTrf ? 'text-muted' : 'text-red');
  let prefix = isIncome ? '+' : (isTrf ? '' : '-');

  let transferAccHtml = "";
  if (isTrf) {
    const pairIn = allTransactions.find(t => t.linkedId === tx.linkedId && t.type === 'Transfer In');
    const toAccName = pairIn ? getAccountName(pairIn.accountId) : "Unknown";
    transferAccHtml = `
      <div class="flex justify-between" style="padding:12px 0; border-bottom:1px solid var(--border);">
        <span class="text-muted font-semibold">Route</span><span class="font-bold">${escapeHTML(getAccountName(tx.accountId))} → ${escapeHTML(toAccName)}</span>
      </div>
      <div class="flex justify-between" style="padding:12px 0; border-bottom:1px solid var(--border);">
        <span class="text-muted font-semibold">Ref ID</span><span class="font-bold" style="font-size:11px;">${escapeHTML(tx.linkedId)}</span>
      </div>`;
  }

  let html = `
    <div style="text-align:center; margin-bottom:24px;">
      <p class="text-muted" style="margin-bottom:4px; text-transform:uppercase; font-size:12px; font-weight:700; letter-spacing: 0.5px;">${escapeHTML(tx.type)}</p>
      <h2 class="${typeColor}" style="font-size:36px; font-weight:800; letter-spacing: -1px;">${prefix}${formatMoney(tx.amount)}</h2>
    </div>
    <div class="card" style="margin:0; box-shadow:none; background: var(--bg); border: none;">
      <div class="flex justify-between" style="padding:12px 0; border-bottom:1px solid var(--border);">
        <span class="text-muted font-semibold">Date</span><span class="font-bold">${escapeHTML(tx.date)} at ${escapeHTML(formatTime12h(tx.time))}</span>
      </div>
      ${isTrf ? transferAccHtml : `
      <div class="flex justify-between" style="padding:12px 0; border-bottom:1px solid var(--border);">
        <span class="text-muted font-semibold">Category</span><span class="font-bold">${escapeHTML(tx.category)}</span>
      </div>
      <div class="flex justify-between" style="padding:12px 0; border-bottom:1px solid var(--border);">
        <span class="text-muted font-semibold">Account</span><span class="font-bold">${escapeHTML(getAccountName(tx.accountId))}</span>
      </div>`}
      <div class="flex justify-between" style="padding:12px 0; flex-direction:column; gap:6px;">
        <span class="text-muted font-semibold">Description</span>
        <span class="font-bold">${escapeHTML(tx.desc || '—')}</span>
      </div>
    </div>
  `;
  document.getElementById('details-content').innerHTML = html;
  document.getElementById('details-modal').classList.add('active');
}

function closeDetailsModal() { document.getElementById('details-modal').classList.remove('active'); }

function openEditTransaction() {
  closeDetailsModal();
  document.getElementById('form-modal-title').innerText = "Edit Transaction";
  document.getElementById('tx-id').value = currentTx.id;
  document.getElementById('add-modal').classList.add('active');

  let baseType = currentTx.type.includes('Transfer') ? 'Transfer' : currentTx.type;
  switchTxTab(baseType);
  document.querySelectorAll('.tx-tab').forEach(t => t.classList.add('disabled'));

  document.getElementById('tx-amount').value = currentTx.amount;
  document.getElementById('tx-date').value = currentTx.date;
  document.getElementById('tx-time').value = currentTx.time || "12:00";
  document.getElementById('tx-desc').value = currentTx.desc || "";

  if (baseType === 'Transfer') {
    document.getElementById('tx-account').value = currentTx.accountId;
    const pairIn = allTransactions.find(t => t.linkedId === currentTx.linkedId && t.type === 'Transfer In');
    if (pairIn) document.getElementById('tx-to-account').value = pairIn.accountId;
  } else {
    document.getElementById('tx-account').value = currentTx.accountId;
    document.getElementById('tx-category').value = currentTx.category;
  }
}

async function confirmDelete() {
  if (!confirm("Are you sure you want to delete this transaction?")) return;
  closeDetailsModal();
  toggleLoader(true);
  try {
    if (currentTx.linkedId) {
      const pairSnap = await db.collection('transactions').where('linkedId', '==', currentTx.linkedId).get();
      const batch = db.batch();
      pairSnap.forEach(doc => batch.delete(doc.ref));
      await batch.commit();
    } else {
      await db.collection('transactions').doc(currentTx.id).delete();
    }
    showToast("Deleted successfully");
    await syncAllData();
  } catch (err) {
    console.error(err);
    showToast("Delete failed");
  }
  toggleLoader(false);
}

// ==========================================
// 9. HISTORY & ADVANCED FILTERS
// ==========================================
function toggleCustomDate() {
  let show = document.getElementById('filter-date').value === 'Custom';
  document.getElementById('custom-date-group').classList.toggle('hidden', !show);
}

function clearFilters() {
  document.getElementById('search-tx').value = '';
  document.getElementById('filter-type').value = 'All';
  document.getElementById('filter-date').value = 'All';
  document.getElementById('filter-cat').value = 'All';
  document.getElementById('filter-acc').value = 'All';
  toggleCustomDate();
  filterTransactions();
}

function filterTransactions() {
  const q = document.getElementById('search-tx').value.toLowerCase();
  const type = document.getElementById('filter-type').value;
  const cat = document.getElementById('filter-cat').value;
  const acc = document.getElementById('filter-acc').value;
  const dateRange = document.getElementById('filter-date').value;

  let now = new Date();
  let todayStr = getLocalDateStr(now);

  // Start of Week (Monday)
  let day = now.getDay();
  let weekStartObj = new Date(now);
  weekStartObj.setDate(now.getDate() - day + (day === 0 ? -6 : 1));
  let weekStartStr = getLocalDateStr(weekStartObj);

  let visibleTx = allTransactions.filter(tx => tx.type !== 'Transfer In');

  let filtered = visibleTx.filter(tx => {
    let descStr = (tx.desc || '').toLowerCase();
    let catStr = (tx.category || '').toLowerCase();

    if (q && !descStr.includes(q) && !catStr.includes(q)) return false;
    if (type !== 'All') {
      if (type === 'Transfer' && !tx.type.includes('Transfer')) return false;
      else if (type !== 'Transfer' && tx.type !== type) return false;
    }
    if (cat !== 'All' && tx.category !== cat) return false;
    if (acc !== 'All' && tx.accountId !== acc) return false;

    if (dateRange === 'Today' && tx.date !== todayStr) return false;
    if (dateRange === 'Week' && (tx.date < weekStartStr || tx.date > todayStr)) return false;
    if (dateRange === 'Month' && (tx.date || "").substring(0, 7) !== todayStr.substring(0, 7)) return false;
    if (dateRange === 'Custom') {
      let s = document.getElementById('filter-start').value;
      let e = document.getElementById('filter-end').value;
      if (s && tx.date < s) return false;
      if (e && tx.date > e) return false;
    }
    return true;
  });

  document.getElementById('tx-count').innerText = `${filtered.length} txns`;
  document.getElementById('full-tx-list').innerHTML = filtered.length
    ? filtered.map(tx => renderTxCard(tx, true)).join('')
    : '<div style="text-align:center; padding:50px 20px; color:var(--text-muted); font-weight:600;">No transactions match criteria.</div>';
}

// ==========================================
// 10. ANALYTICS ENGINE (INSTANT LOCAL COMPUTE)
// ==========================================
function resetOffsetAndLoad() { analyticsOffset = 0; loadAnalytics(); }
function changeOffset(step) {
  if (document.getElementById('timeframe-filter').value === 'All') {
    return showToast("Offset not available for All Time");
  }
  analyticsOffset += step;
  loadAnalytics();
}

function loadAnalytics() {
  const timeframe = document.getElementById('timeframe-filter').value;
  let start = new Date();
  let end = new Date();
  start.setHours(0, 0, 0, 0);
  end.setHours(23, 59, 59, 999);

  if (timeframe === 'Daily') {
    start.setDate(start.getDate() + analyticsOffset);
    end = new Date(start); end.setHours(23, 59, 59, 999);
  } else if (timeframe === 'Weekly') {
    let day = start.getDay();
    let diff = start.getDate() - day + (day === 0 ? -6 : 1) + (analyticsOffset * 7);
    start.setDate(diff);
    end = new Date(start); end.setDate(start.getDate() + 6); end.setHours(23, 59, 59, 999);
  } else if (timeframe === 'Monthly') {
    start = new Date(start.getFullYear(), start.getMonth() + analyticsOffset, 1, 0, 0, 0);
    end = new Date(start.getFullYear(), start.getMonth() + 1, 0, 23, 59, 59, 999);
  } else if (timeframe === 'Yearly') {
    start = new Date(start.getFullYear() + analyticsOffset, 0, 1, 0, 0, 0);
    end = new Date(start.getFullYear(), 11, 31, 23, 59, 59, 999);
  } else {
    start = new Date(0);
  }

  let currentMonthStr = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}`;
  let budget = getMonthlyBudget(currentMonthStr);

  let prevStart = new Date(start), prevEnd = new Date(end);
  if (timeframe === 'Monthly') {
    prevStart = new Date(start.getFullYear(), start.getMonth() - 1, 1, 0, 0, 0);
    prevEnd = new Date(start.getFullYear(), start.getMonth(), 0, 23, 59, 59, 999);
  }

  let incomeTotal = 0, expenseTotal = 0, prevIncomeTotal = 0, prevExpenseTotal = 0;
  let categoryExp = {}, dailyExp = {}, allExpenses = [], monthlyTrends = {}, accountBals = {};

  accountsList.forEach(a => accountBals[a.name] = parseFloat(a.openingBalance) || 0);

  allTransactions.forEach(tx => {
    if (!tx.date) return;
    let [y, m, d] = tx.date.split('-').map(Number);
    let txDate = new Date(y, m - 1, d, 12, 0, 0);
    let amt = parseFloat(tx.amount) || 0;

    let accName = getAccountName(tx.accountId);
    if (accountBals[accName] !== undefined) {
      if (tx.type === 'Income' || tx.type === 'Transfer In') accountBals[accName] += amt;
      else if (tx.type === 'Expense' || tx.type === 'Transfer Out') accountBals[accName] -= amt;
    }

    let mKey = `${y}-${String(m).padStart(2, '0')}`;
    let mLabel = txDate.toLocaleDateString('en-US', { month: 'short', year: '2-digit' });
    if (!monthlyTrends[mKey]) monthlyTrends[mKey] = { label: mLabel, inc: 0, exp: 0 };
    if (tx.type === 'Income') monthlyTrends[mKey].inc += amt;
    if (tx.type === 'Expense') monthlyTrends[mKey].exp += amt;

    if (timeframe !== 'All' && txDate >= prevStart && txDate <= prevEnd) {
      if (tx.type === 'Income') prevIncomeTotal += amt;
      if (tx.type === 'Expense') prevExpenseTotal += amt;
    }

    if (timeframe !== 'All' && (txDate < start || txDate > end)) return;

    if (tx.type === 'Income') {
      incomeTotal += amt;
    } else if (tx.type === 'Expense') {
      expenseTotal += amt;
      categoryExp[tx.category] = (categoryExp[tx.category] || 0) + amt;
      allExpenses.push({ cat: tx.category, desc: tx.desc || 'No description', amount: amt });
      let dayStr = txDate.toLocaleDateString('en-US', { month: 'short', day: '2-digit' });
      dailyExp[dayStr] = (dailyExp[dayStr] || 0) + amt;
    }
  });

  let catArray = Object.keys(categoryExp).map(k => [k, categoryExp[k]]);
  let dailyArray = Object.keys(dailyExp).reverse().map(k => [k, dailyExp[k]]);
  let accArray = Object.keys(accountBals).map(k => [k, accountBals[k]]);
  let trendArray = Object.keys(monthlyTrends).sort().slice(-6).map(k => {
    const t = monthlyTrends[k];
    return [t.label, t.inc, t.exp, t.inc - t.exp];
  });

  allExpenses.sort((a, b) => b.amount - a.amount);

  let label = "All Time";
  if (timeframe === 'Daily') label = start.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  else if (timeframe === 'Weekly') label = `${start.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })} - ${end.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}`;
  else if (timeframe === 'Monthly') label = start.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  else if (timeframe === 'Yearly') label = String(start.getFullYear());

  let insights = [];
  if (timeframe === 'Monthly') {
    let savings = incomeTotal - expenseTotal;
    let prevSavings = prevIncomeTotal - prevExpenseTotal;
    if (expenseTotal > budget && budget > 0) insights.push(`⚠️ You exceeded your monthly budget by ৳${(expenseTotal - budget).toLocaleString()}.`);
    else if (expenseTotal > budget * 0.8 && budget > 0) insights.push(`⚠️ You have used ${((expenseTotal / budget) * 100).toFixed(1)}% of your budget.`);
    if (savings > prevSavings && prevSavings > 0) insights.push(`📈 Your savings increased by ${(((savings - prevSavings) / prevSavings) * 100).toFixed(0)}% compared to last month.`);
    if (expenseTotal > prevExpenseTotal && prevExpenseTotal > 0) insights.push(`💡 You spent ${(((expenseTotal - prevExpenseTotal) / prevExpenseTotal) * 100).toFixed(0)}% more than last month.`);
    if (allExpenses.length > 0) insights.push(`💡 ${allExpenses[0].cat} is your highest expense category.`);
  }
  if (insights.length === 0) insights.push("Start adding more transactions to unlock financial insights.");

  const data = {
    income: incomeTotal, expense: expenseTotal,
    categories: catArray, dailyTrend: dailyArray, trends: trendArray, accounts: accArray,
    topExpenses: allExpenses.slice(0, 3), budget, label, insights
  };

  window.currentAnalyticsData = data;
  document.getElementById('analytics-period').innerText = data.label;
  document.getElementById('insights-list').innerHTML = data.insights.map(i => `<li>${escapeHTML(i)}</li>`).join('');

  document.getElementById('top-expenses-list').innerHTML = data.topExpenses.length ? data.topExpenses.map((t, i) => `
    <div class="flex justify-between items-center" style="padding:16px 0; border-bottom:1px solid var(--border);">
      <div><strong class="text-muted" style="margin-right:10px; font-size:16px;">#${i + 1}</strong> <span class="font-bold" style="font-size:15px;">${escapeHTML(t.cat)}</span> <small style="display:block;color:var(--text-muted);margin-top:6px; font-weight:600;">${escapeHTML(t.desc)}</small></div>
      <strong class="text-red" style="font-size:16px;">-${formatMoney(t.amount)}</strong>
    </div>`).join('') : "<div style='color:var(--text-muted); padding:15px 0; font-weight:600;'>No data found</div>";

  drawCharts(data);
}

function drawCharts(data) {
  if (typeof google === 'undefined' || !google.visualization || !data) return;
  const isDark = document.body.classList.contains('dark-mode');
  const txtColor = isDark ? '#8AA396' : '#64748B';
  const gridColor = isDark ? 'rgba(0,137,85,0.08)' : '#D1E0D8';

  const commonOptions = {
    backgroundColor: 'transparent',
    fontName: "'Inter', sans-serif",
    hAxis: { textStyle: { color: txtColor, bold: true }, gridlines: { color: gridColor }, baselineColor: gridColor },
    vAxis: { textStyle: { color: txtColor, bold: true }, gridlines: { color: gridColor }, baselineColor: gridColor },
    legend: { textStyle: { color: txtColor, bold: true } },
    chartArea: { width: '85%', height: '75%' },
    animation: { startup: true, duration: 500, easing: 'out' }
  };

  let barData = google.visualization.arrayToDataTable([['Type', 'Amount', { role: 'style' }], ['Income', data.income, 'color: #008955'], ['Expense', data.expense, 'color: #E82540']]);
  new google.visualization.BarChart(document.getElementById('bar-chart')).draw(barData, Object.assign({}, commonOptions, { legend: 'none', chartArea: { width: '80%', height: '70%' } }));

  let donutData = new google.visualization.DataTable(); donutData.addColumn('string', 'Category'); donutData.addColumn('number', 'Amount'); donutData.addRows(data.categories.length ? data.categories : [['No Data', 0]]);
  new google.visualization.PieChart(document.getElementById('donut-chart')).draw(donutData, Object.assign({}, commonOptions, { pieHole: 0.5, legend: { position: 'bottom', textStyle: { color: txtColor, bold: true } }, chartArea: { width: '90%', height: '80%' } }));

  let lineData = new google.visualization.DataTable(); lineData.addColumn('string', 'Day'); lineData.addColumn('number', 'Expense'); lineData.addRows(data.dailyTrend.length ? data.dailyTrend : [['N/A', 0]]);
  new google.visualization.AreaChart(document.getElementById('line-chart')).draw(lineData, Object.assign({}, commonOptions, { legend: 'none', colors: ['#E82540'] }));

  let trendData = new google.visualization.DataTable(); trendData.addColumn('string', 'Month'); trendData.addColumn('number', 'Income'); trendData.addColumn('number', 'Expense'); trendData.addColumn('number', 'Savings'); trendData.addRows(data.trends.length ? data.trends : [['N/A', 0, 0, 0]]);
  new google.visualization.ColumnChart(document.getElementById('trend-chart')).draw(trendData, Object.assign({}, commonOptions, { legend: 'bottom', colors: ['#008955', '#E82540', '#FBBF24'] }));

  let catBarData = new google.visualization.DataTable(); catBarData.addColumn('string', 'Category'); catBarData.addColumn('number', 'Amount'); catBarData.addRows(data.categories.length ? data.categories : [['N/A', 0]]);
  new google.visualization.BarChart(document.getElementById('cat-bar-chart')).draw(catBarData, Object.assign({}, commonOptions, { legend: 'none', colors: ['#00A667'] }));

  let accData = new google.visualization.DataTable(); accData.addColumn('string', 'Account'); accData.addColumn('number', 'Balance'); accData.addRows(data.accounts.length ? data.accounts : [['N/A', 0]]);
  new google.visualization.ColumnChart(document.getElementById('acc-chart')).draw(accData, Object.assign({}, commonOptions, { legend: 'none', colors: ['#FBBF24'] }));
}

// ==========================================
// 11. NEW MANAGEMENT FEATURES (ACCOUNTS, CATEGORIES, BUDGET, PIN, CSV)
// ==========================================
function openManageAccounts() {
  renderManageAccounts();
  document.getElementById('accounts-modal').classList.add('active');
}
function renderManageAccounts() {
  document.getElementById('manage-acc-list').innerHTML = accountsList.map(a => `
    <div class="manage-item">
      <div><strong>${escapeHTML(a.name)}</strong><small>${escapeHTML(a.type)} • Opening: ${formatMoney(a.openingBalance)}</small></div>
      <button class="text-red font-bold" onclick="deleteAccount('${a.id}')">Remove</button>
    </div>`).join('');
}
async function addNewAccount(e) {
  e.preventDefault();
  const name = document.getElementById('new-acc-name').value.trim();
  const type = document.getElementById('new-acc-type').value;
  const openingBalance = parseFloat(document.getElementById('new-acc-bal').value) || 0;
  const id = "ACC_" + Date.now();
  await db.collection('accounts').doc(id).set({ id, name, type, openingBalance, status: "Active" });
  document.getElementById('new-acc-name').value = "";
  document.getElementById('new-acc-bal').value = "0";
  showToast("Account added!");
  await syncAllData();
  renderManageAccounts();
}
async function deleteAccount(id) {
  if (!confirm("Remove this account? Past transactions will remain in history.")) return;
  await db.collection('accounts').doc(id).update({ status: "Inactive" });
  showToast("Account removed");
  await syncAllData();
  renderManageAccounts();
}

function openManageCategories() {
  renderManageCategories();
  document.getElementById('categories-modal').classList.add('active');
}
function renderManageCategories() {
  document.getElementById('manage-cat-list').innerHTML = categoriesList.map(c => `
    <div class="manage-item">
      <div><strong>${c.icon} ${escapeHTML(c.name)}</strong><small>${escapeHTML(c.type)}</small></div>
      <button class="text-red font-bold" onclick="deleteCategory('${c.id}')">Remove</button>
    </div>`).join('');
}
async function addNewCategory(e) {
  e.preventDefault();
  const icon = document.getElementById('new-cat-icon').value.trim() || "📌";
  const name = document.getElementById('new-cat-name').value.trim();
  const type = document.getElementById('new-cat-type').value;
  const id = "CAT_" + Date.now();
  await db.collection('categories').doc(id).set({ id, name, type, icon, status: "Active" });
  document.getElementById('new-cat-name').value = "";
  showToast("Category added!");
  await syncAllData();
  renderManageCategories();
}
async function deleteCategory(id) {
  if (!confirm("Remove this category?")) return;
  await db.collection('categories').doc(id).update({ status: "Inactive" });
  showToast("Category removed");
  await syncAllData();
  renderManageCategories();
}

function openBudgetModal() {
  let targetDate = new Date(new Date().getFullYear(), new Date().getMonth() + dashMonthOffset, 1);
  let targetMonthStr = `${targetDate.getFullYear()}-${String(targetDate.getMonth() + 1).padStart(2, '0')}`;
  document.getElementById('budget-month-title').innerText = `Budget for ${targetDate.toLocaleString('default', { month: 'long', year: 'numeric' })}`;
  document.getElementById('input-monthly-budget').value = getMonthlyBudget(targetMonthStr);
  document.getElementById('budget-modal').classList.add('active');
}
async function saveMonthlyBudget(e) {
  e.preventDefault();
  let targetDate = new Date(new Date().getFullYear(), new Date().getMonth() + dashMonthOffset, 1);
  let targetMonthStr = `${targetDate.getFullYear()}-${String(targetDate.getMonth() + 1).padStart(2, '0')}`;
  let newBudget = parseFloat(document.getElementById('input-monthly-budget').value) || 0;

  await db.collection('budgets').doc(targetMonthStr).set({ budget: newBudget, updatedAt: Date.now() });
  if (dashMonthOffset === 0) {
    await db.collection('settings').doc('config').update({ monthlyBudget: newBudget });
  }
  closeModal('budget-modal');
  showToast("Budget updated!");
  await syncAllData();
}

function openPinModal() {
  document.getElementById('input-new-pin').value = "";
  document.getElementById('pin-modal').classList.add('active');
}
async function saveNewPin(e) {
  e.preventDefault();
  const newPin = document.getElementById('input-new-pin').value.trim();
  if (newPin.length !== 6 || isNaN(newPin)) {
    return showToast("PIN must be 6 digits");
  }
  await db.collection('settings').doc('config').update({ pin: newPin });
  appConfig.pin = newPin;
  closeModal('pin-modal');
  showToast("PIN updated successfully!");
}

function exportToCSV() {
  if (!allTransactions.length) return showToast("No transactions to export");
  let csv = "\uFEFFDate,Time,Type,Category,Account,Amount,Description\n";
  allTransactions.forEach(tx => {
    const row = [
      tx.date,
      formatTime12h(tx.time),
      tx.type,
      `"${(tx.category || '').replace(/"/g, '""')}"`,
      `"${getAccountName(tx.accountId).replace(/"/g, '""')}"`,
      tx.amount,
      `"${(tx.desc || '').replace(/"/g, '""')}"`
    ];
    csv += row.join(",") + "\n";
  });
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `MyFinance_Backup_${getLocalDateStr()}.csv`;
  a.click();
  URL.revokeObjectURL(url);
  showToast("CSV Backup Downloaded!");
}

// ==========================================
// 12. NAVIGATION & SETTINGS
// ==========================================
function navTo(page) {
  document.querySelectorAll('.view').forEach(v => { v.classList.remove('active'); v.classList.add('hidden'); });
  document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));

  const target = document.getElementById(`view-${page}`);
  if (target) { target.classList.remove('hidden'); target.classList.add('active'); }

  const tabs = { 'home': 1, 'transactions': 2, 'analytics': 4, 'more': 5 };
  if (tabs[page]) {
    const activeBtn = document.querySelector(`.bottom-nav > button:nth-child(${tabs[page]})`);
    if (activeBtn) activeBtn.classList.add('active');
  }

  if (page === 'home') renderDashboard();
  else if (page === 'transactions') filterTransactions();
  else if (page === 'analytics') resetOffsetAndLoad();

  window.scrollTo(0, 0);
}

function toggleDarkMode() {
  document.body.classList.toggle('dark-mode');
  const isDark = document.body.classList.contains('dark-mode');
  localStorage.setItem('theme', isDark ? 'dark' : 'light');
  showToast(isDark ? "Dark Mode Enabled" : "Light Mode Enabled");
  if (!document.getElementById('view-analytics').classList.contains('hidden') && window.currentAnalyticsData) {
    drawCharts(window.currentAnalyticsData);
  }
}

function logout() {
  document.getElementById('app-shell').classList.remove('active');
  document.getElementById('app-shell').classList.add('hidden');
  document.getElementById('pin-screen').classList.add('active');
  dashMonthOffset = 0;
  navTo('home');
  clearPin();
  showToast("App Locked");
}