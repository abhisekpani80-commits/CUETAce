/**
 * CUET TEST — Shared Utilities
 * Firebase Auth + Firestore integrated
 */

// ─── STORAGE HELPERS ─────────────────────────────────────────────────────────
const Store = {
    get(key, def = null) {
        try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : def; } catch { return def; }
    },
    set(key, val) {
        try { localStorage.setItem(key, JSON.stringify(val)); } catch {}
    },
    remove(key) { localStorage.removeItem(key); },
    clear() { localStorage.clear(); }
};

// ─── DATE / TIME HELPERS ─────────────────────────────────────────────────────
function formatTime(seconds) {
    if (seconds < 0) seconds = 0;
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = seconds % 60;
    return [h, m, s].map(v => String(v).padStart(2, '0')).join(':');
}
function formatDate(isoStr) {
    if (!isoStr) return '—';
    return new Date(isoStr).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}
function formatDateTimeIN(isoStr) {
    if (!isoStr) return '—';
    return new Date(isoStr).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}
function nowISO() { return new Date().toISOString(); }

// ─── SCORING ENGINE ──────────────────────────────────────────────────────────
function calculateScore(questions, answers) {
    let correct = 0, incorrect = 0, unattempted = 0;
    questions.forEach(q => {
        const ans = answers[q.id];
        if (!ans || !ans.selectedAnswer) { unattempted++; }
        else if (ans.selectedAnswer === q.correctAnswer) { correct++; }
        else { incorrect++; }
    });
    const rawScore = correct * 5;
    const negativeMarks = incorrect * 1;
    const netScore = rawScore - negativeMarks;
    return { correct, incorrect, unattempted, attempted: correct + incorrect, rawScore, negativeMarks, netScore };
}

function calculatePercentile(netScore, testId) {
    const allScores = Store.get('allScores', []);
    const relevant = allScores.filter(s => s.testId === testId).map(s => s.netScore);
    if (!relevant.length) return 100;
    const below = relevant.filter(s => s < netScore).length;
    return Math.round((below / relevant.length) * 100 * 10) / 10;
}

// ─── PALETTE STATE LOGIC ─────────────────────────────────────────────────────
const PALETTE = {
    NOT_VISITED: 'not-visited', NOT_ANSWERED: 'not-answered',
    ANSWERED: 'answered', MARKED_NO_ANS: 'marked-no-ans', ANSWERED_MARKED: 'answered-marked',
};
function getPaletteState(status, markedForReview, selectedAnswer) {
    if (status === 'not-visited') return PALETTE.NOT_VISITED;
    if (markedForReview && selectedAnswer) return PALETTE.ANSWERED_MARKED;
    if (markedForReview && !selectedAnswer) return PALETTE.MARKED_NO_ANS;
    if (selectedAnswer) return PALETTE.ANSWERED;
    return PALETTE.NOT_ANSWERED;
}
function getPaletteColor(state) {
    const map = { [PALETTE.NOT_VISITED]:'#9E9E9E',[PALETTE.NOT_ANSWERED]:'#F44336',[PALETTE.ANSWERED]:'#4CAF50',[PALETTE.MARKED_NO_ANS]:'#7B1FA2',[PALETTE.ANSWERED_MARKED]:'#7B1FA2' };
    return map[state] || '#9E9E9E';
}

// ─── FIREBASE AUTH HELPERS ───────────────────────────────────────────────────
// Internal: convert roll number to Firebase email
function rollToEmail(rollNumber) {
    return rollNumber.toLowerCase().trim() + '@cuettest.in';
}

// Register new user with Firebase Auth + save profile to Firestore
async function registerUser(rollNumber, name, dob, password, email) {
    if (!window.firebaseAuth || !window.firebaseDB) {
        throw new Error('Firebase not connected. Please check your internet connection.');
    }
    rollNumber = rollNumber.trim().toUpperCase();
    const firebaseEmail = rollToEmail(rollNumber);

    // Check if roll number already taken (Firestore)
    const existing = await window.firebaseDB.collection('users').doc(rollNumber).get();
    if (existing.exists) {
        throw new Error('This Roll Number is already registered. Please login instead.');
    }

    // Create Firebase Auth account
    const cred = await window.firebaseAuth.createUserWithEmailAndPassword(firebaseEmail, password);

    // Save profile to Firestore
    const profile = {
        rollNumber,
        name: name.trim(),
        dob: dob.trim(),
        email: email ? email.trim().toLowerCase() : '',
        createdAt: nowISO(),
        isAdmin: false,
        isSuspended: false,
        uid: cred.user.uid
    };
    await window.firebaseDB.collection('users').doc(rollNumber).set(profile);

    // Update Firebase display name
    await cred.user.updateProfile({ displayName: name.trim() });

    return profile;
}

// Login with Roll Number + DOB + Password
async function loginUser(rollNumber, dob, password) {
    if (!window.firebaseAuth || !window.firebaseDB) {
        throw new Error('Firebase not connected. Please check your internet connection.');
    }
    rollNumber = rollNumber.trim().toUpperCase();
    const firebaseEmail = rollToEmail(rollNumber);

    // Sign in with Firebase Auth
    await window.firebaseAuth.signInWithEmailAndPassword(firebaseEmail, password);

    // Fetch profile from Firestore
    const doc = await window.firebaseDB.collection('users').doc(rollNumber).get();
    if (!doc.exists) {
        await window.firebaseAuth.signOut();
        throw new Error('Account profile not found. Please contact support.');
    }

    const profile = doc.data();

    // Check suspension
    if (profile.isSuspended) {
        await window.firebaseAuth.signOut();
        throw new Error('🚫 Your account has been suspended. Contact WhatsApp support: +91 9556436685');
    }

    // Verify DOB
    if (profile.dob !== dob.trim()) {
        await window.firebaseAuth.signOut();
        throw new Error('❌ Incorrect Date of Birth. Please check and try again.');
    }

    // Save to local session cache
    Store.set('currentUser', profile);
    return profile;
}

// ─── SESSION HELPERS ─────────────────────────────────────────────────────────
function getCurrentUser() { return Store.get('currentUser', null); }
function setCurrentUser(user) { Store.set('currentUser', user); }

function logout() {
    Store.remove('currentUser');
    if (window.firebaseAuth) {
        window.firebaseAuth.signOut().catch(() => {});
    }
    window.location.href = 'index.html';
}

// requireAuth: shows loading spinner, waits for Firebase Auth state, then resolves
// Pages call: requireAuth(function(user) { /* page init code */ });
function requireAuth(callback) {
    // Show loading overlay immediately
    const overlay = document.createElement('div');
    overlay.id = 'auth-loading';
    overlay.style.cssText = 'position:fixed;inset:0;background:#fff;display:flex;align-items:center;justify-content:center;z-index:99999;flex-direction:column;gap:16px;';
    overlay.innerHTML = '<div style="width:40px;height:40px;border:4px solid #e0e0e0;border-top-color:#003580;border-radius:50%;animation:spin 0.8s linear infinite;"></div><div style="color:#003580;font-weight:700;font-family:sans-serif;">Verifying session...</div><style>@keyframes spin{to{transform:rotate(360deg)}}</style>';
    document.body.appendChild(overlay);

    // If Firebase is available, use auth state observer
    if (window.firebaseAuth) {
        const unsub = window.firebaseAuth.onAuthStateChanged(async (fbUser) => {
            unsub(); // only fire once
            if (!fbUser) {
                Store.remove('currentUser');
                window.location.href = 'index.html';
                return;
            }
            // Get cached profile or fetch from Firestore
            let user = Store.get('currentUser', null);
            if (!user) {
                try {
                    // Extract roll from Firebase email (xxx@cuettest.in)
                    const roll = fbUser.email.replace('@cuettest.in', '').toUpperCase();
                    const doc = await window.firebaseDB.collection('users').doc(roll).get();
                    if (!doc.exists) { logout(); return; }
                    user = doc.data();
                    Store.set('currentUser', user);
                } catch(e) { logout(); return; }
            }
            // Check suspension (cached for 15 min)
            const lastCheck = sessionStorage.getItem('suspend_check_' + user.rollNumber);
            const now = Date.now();
            if (window.firebaseDB && (!lastCheck || (now - parseInt(lastCheck)) > 15 * 60 * 1000)) {
                try {
                    const doc = await window.firebaseDB.collection('users').doc(user.rollNumber).get();
                    sessionStorage.setItem('suspend_check_' + user.rollNumber, now);
                    if (doc.exists && doc.data().isSuspended) {
                        alert('🚫 Your account has been suspended. Contact support.');
                        logout(); return;
                    }
                    // Refresh local profile
                    if (doc.exists) { user = doc.data(); Store.set('currentUser', user); }
                } catch(e) {}
            }
            overlay.remove();
            callback(user);
        });
    } else {
        // Fallback: localStorage only (no Firebase)
        const user = Store.get('currentUser', null);
        overlay.remove();
        if (!user) { window.location.href = 'index.html'; return; }
        callback(user);
    }
}

// ─── ACTIVITY LOGGING ────────────────────────────────────────────────────────
async function logUserActivity(event) {
    event = event || 'LOGIN';
    const user = getCurrentUser();
    if (!user || !window.firebaseDB) return;
    if (event === 'PAGE_VIEW' && Math.random() > 0.1) return;
    try {
        const lastLog = sessionStorage.getItem('last_log_' + event);
        const now = Date.now();
        if (lastLog && (now - parseInt(lastLog)) < 60000) return;
        const activity = {
            rollNumber: user.rollNumber, name: user.name,
            timestamp: nowISO(), event: event,
            device: navigator.userAgent.substring(0, 100),
            url: window.location.pathname
        };
        await window.firebaseDB.collection('logs').add(activity);
        sessionStorage.setItem('last_log_' + event, now);
        if (event === 'LOGIN') {
            await window.firebaseDB.collection('users').doc(user.rollNumber).set(
                { lastLogin: nowISO() }, { merge: true }
            );
        }
    } catch(err) { console.warn('Activity log failed:', err.message); }
}

// ─── RESET PASSWORD ──────────────────────────────────────────────────────────
async function sendPasswordReset(rollNumber) {
    if (!window.firebaseAuth) throw new Error('Firebase not connected.');
    const email = rollToEmail(rollNumber.trim().toUpperCase());
    // Note: Firebase will send to the internal email - for real password reset,
    // admin should handle it or user contacts support
    await window.firebaseAuth.sendPasswordResetEmail(email);
}

// ─── WHATSAPP LINKS ──────────────────────────────────────────────────────────
const WA_NUMBER = '919556436685';
function waLink(text) { return 'https://wa.me/' + WA_NUMBER + '?text=' + encodeURIComponent(text); }
const waLinks = {
    support: () => waLink('Hi, I need help with the CUET TEST Portal'),
    forgotPassword: (roll) => waLink('Hi, I forgot my password. My Roll Number is ' + roll),
    unlockSingle: (testName) => waLink('Hi, I want to unlock the single test: ' + testName + ' @ ₹49'),
    unlockSubject: (subject) => waLink('Hi, I want to unlock the ' + subject + ' Subject Pack @ ₹149'),
    fullSeries: () => waLink('Hi, I want to unlock the Full Series Pass @ ₹399'),
    weeklyPass: () => waLink('Hi, I want to unlock the Weekly Pass @ ₹99/week'),
};

// ─── UNLOCK CODE HELPERS ─────────────────────────────────────────────────────
function generateUnlockCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const part = (n) => Array.from({ length: n }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
    return 'CUET-' + part(4) + '-' + part(4);
}
function isValidCodeFormat(code) {
    return /^CUET-[A-Z0-9]{4}-[A-Z0-9]{4}$/i.test(code.trim().toUpperCase());
}
function validateUnlockCode(code, rollNumber, testId) {
    const codes = Store.get('unlockCodes', []);
    const c = codes.find(x => x.code === code.trim().toUpperCase());
    if (!c) return { ok: false, msg: 'Invalid code. Please check and try again.' };
    if (c.status === 'used') return { ok: false, msg: 'This code has already been used.' };
    if (new Date() > new Date(c.expiresAt)) return { ok: false, msg: 'This code has expired. Contact WhatsApp for a new one.', expired: true };
    if (c.issuedTo && c.issuedTo !== rollNumber) return { ok: false, msg: 'This code was issued for a different account.' };
    if (c.testId !== testId) return { ok: false, msg: 'This code is not valid for this test.' };
    c.status = 'used'; c.redeemedAt = nowISO(); c.redeemedBy = rollNumber;
    Store.set('unlockCodes', codes);
    const unlocked = Store.get('unlocked_' + rollNumber, []);
    if (!unlocked.includes(testId)) unlocked.push(testId);
    Store.set('unlocked_' + rollNumber, unlocked);
    return { ok: true, msg: 'Test unlocked successfully!' };
}
function isTestUnlocked(rollNumber, testId) {
    const test = TEST_LIST.find(t => t.id === testId);
    if (!test) return false;
    if (test.isFree) return true;
    const unlocked = Store.get('unlocked_' + rollNumber, []);
    if (unlocked.includes('FULL_SERIES') || unlocked.includes('WEEKLY_PASS')) return true;
    if (unlocked.includes(testId)) return true;
    if (unlocked.includes('SUBJECT_' + test.subject.toUpperCase())) return true;
    return false;
}

// ─── HELPERS ─────────────────────────────────────────────────────────────────
function initials(name) {
    return name.split(' ').slice(0, 2).map(w => w[0]).join('').toUpperCase();
}
function avatarSVG(name, size) {
    size = size || 40;
    const text = initials(name);
    return '<svg width="' + size + '" height="' + size + '" viewBox="0 0 ' + size + ' ' + size + '" style="border-radius:50%;border:2px solid rgba(255,255,255,0.4)"><rect width="' + size + '" height="' + size + '" rx="' + (size/2) + '" fill="#1a4ba0"/><text x="50%" y="50%" dy="0.35em" text-anchor="middle" fill="white" font-family="Lato,sans-serif" font-weight="700" font-size="' + (size * 0.38) + 'px">' + text + '</text></svg>';
}

function showToast(msg, type, duration) {
    type = type || 'info'; duration = duration || 3000;
    let container = document.getElementById('toast-container');
    if (!container) {
        container = document.createElement('div');
        container.id = 'toast-container';
        Object.assign(container.style, { position:'fixed', top:'20px', right:'20px', zIndex:'99999', display:'flex', flexDirection:'column', gap:'8px' });
        document.body.appendChild(container);
    }
    const colors = { info:'#1565C0', success:'#2E7D32', warning:'#E65100', error:'#C62828' };
    const icons = { info:'ℹ️', success:'✅', warning:'⚠️', error:'❌' };
    const toast = document.createElement('div');
    Object.assign(toast.style, { background:'#fff', borderLeft:'4px solid ' + (colors[type]||colors.info), padding:'12px 16px', borderRadius:'4px', boxShadow:'0 4px 12px rgba(0,0,0,0.15)', fontSize:'13px', fontWeight:'500', maxWidth:'340px', color:'#212121', display:'flex', alignItems:'center', gap:'8px' });
    toast.innerHTML = '<span>' + (icons[type]||icons.info) + '</span><span>' + msg + '</span>';
    container.appendChild(toast);
    setTimeout(() => { toast.style.opacity='0'; toast.style.transition='opacity 0.3s'; setTimeout(() => toast.remove(), 300); }, duration);
}

// ─── TEST LIST ────────────────────────────────────────────────────────────────
const TEST_LIST = [
    // FREE TESTS (5 total — one per subject)
    { id:'MOCK001', title:'General Test — Free Mock 1', subject:'General Test', section:'Section III', totalQuestions:50, attemptLimit:40, durationMinutes:60, isFree:true, price:0, isPublished:true },
    { id:'PHYS001', title:'Physics — Free Starter Test', subject:'Physics', section:'Section II', totalQuestions:15, attemptLimit:15, durationMinutes:20, isFree:true, price:0, isPublished:true, isNew:true },
    { id:'CHEM001', title:'Chemistry — Free Starter Test', subject:'Chemistry', section:'Section II', totalQuestions:15, attemptLimit:15, durationMinutes:20, isFree:true, price:0, isPublished:true, isNew:true },
    { id:'ENGL001', title:'English — Free Starter Test', subject:'English', section:'Section II', totalQuestions:15, attemptLimit:15, durationMinutes:20, isFree:true, price:0, isPublished:true, isNew:true },
    { id:'GAT001',  title:'GAT — Free Starter Test', subject:'GAT', section:'Section III', totalQuestions:15, attemptLimit:15, durationMinutes:20, isFree:true, price:0, isPublished:true, isNew:true },
    // PREMIUM TESTS
    { id:'MOCK002', title:'General Test — Mock 2', subject:'General Test', section:'Section III', totalQuestions:50, attemptLimit:40, durationMinutes:60, isFree:false, price:49, isPublished:true },
    { id:'MOCK003', title:'General Test — Mock 3', subject:'General Test', section:'Section III', totalQuestions:50, attemptLimit:40, durationMinutes:60, isFree:false, price:49, isPublished:true },
    { id:'PHYS002', title:'Physics — Advanced Mock 1', subject:'Physics', section:'Section II', totalQuestions:50, attemptLimit:40, durationMinutes:45, isFree:false, price:49, isPublished:true },
    { id:'CHEM002', title:'Chemistry — Advanced Mock 1', subject:'Chemistry', section:'Section II', totalQuestions:50, attemptLimit:40, durationMinutes:45, isFree:false, price:49, isPublished:true },
    { id:'ENGL002', title:'English — Advanced Mock 1', subject:'English', section:'Section II', totalQuestions:50, attemptLimit:40, durationMinutes:45, isFree:false, price:49, isPublished:true },
    { id:'GAT002',  title:'GAT — Advanced Mock 1', subject:'GAT', section:'Section III', totalQuestions:50, attemptLimit:40, durationMinutes:45, isFree:false, price:49, isPublished:true },
];

// ─── AI API (Multi-Provider) ──────────────────────────────────────────────────
async function getStoredAPIKey() {
    if (!window.firebaseDB) return null;
    try {
        const doc = await window.firebaseDB.collection('config').doc('api_keys').get();
        if (!doc.exists) return null;
        const d = doc.data();
        // Support both old format (d.anthropic) and new format (d.key + d.provider)
        if (d.key) return { key: d.key, provider: d.provider || 'anthropic' };
        if (d.anthropic) return { key: d.anthropic, provider: 'anthropic' };
        return null;
    } catch(e) { return null; }
}

async function callAI(prompt, systemPrompt) {
    const stored = await getStoredAPIKey();
    if (!stored) throw new Error('NO_KEY');

    const { key, provider } = stored;

    // ── NVIDIA NIM ──
    if (provider === 'nvidia') {
        const res = await fetch('https://integrate.api.nvidia.com/v1/chat/completions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + key },
            body: JSON.stringify({
                model: 'meta/llama-3.1-8b-instruct',
                messages: [{ role: 'system', content: systemPrompt }, { role: 'user', content: prompt }],
                max_tokens: 800, temperature: 0.7
            })
        });
        if (!res.ok) { const e = await res.json().catch(()=>({})); throw new Error(e.message || 'NVIDIA API error ' + res.status); }
        const data = await res.json();
        return data.choices?.[0]?.message?.content || '';
    }

    // ── ANTHROPIC ──
    if (provider === 'anthropic') {
        const res = await fetch('https://api.anthropic.com/v1/messages', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
            body: JSON.stringify({ model: 'claude-haiku-4-5-20251001', max_tokens: 800, system: systemPrompt, messages: [{ role: 'user', content: prompt }] })
        });
        if (!res.ok) { const e = await res.json().catch(()=>({})); throw new Error(e.error?.message || 'Anthropic error ' + res.status); }
        const data = await res.json();
        return data.content?.[0]?.text || '';
    }

    // ── GOOGLE GEMINI ──
    if (provider === 'gemini') {
        const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=' + key, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ contents: [{ parts: [{ text: systemPrompt + '\n\n' + prompt }] }] })
        });
        if (!res.ok) { const e = await res.json().catch(()=>({})); throw new Error(e.error?.message || 'Gemini error ' + res.status); }
        const data = await res.json();
        return data.candidates?.[0]?.content?.parts?.[0]?.text || '';
    }

    // ── OPENAI ──
    if (provider === 'openai') {
        const res = await fetch('https://api.openai.com/v1/chat/completions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + key },
            body: JSON.stringify({
                model: 'gpt-4o-mini',
                messages: [{ role: 'system', content: systemPrompt }, { role: 'user', content: prompt }],
                max_tokens: 800
            })
        });
        if (!res.ok) { const e = await res.json().catch(()=>({})); throw new Error(e.error?.message || 'OpenAI error ' + res.status); }
        const data = await res.json();
        return data.choices?.[0]?.message?.content || '';
    }

    // ── GROQ ──
    if (provider === 'groq') {
        const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + key },
            body: JSON.stringify({
                model: 'llama-3.1-8b-instant',
                messages: [{ role: 'system', content: systemPrompt }, { role: 'user', content: prompt }],
                max_tokens: 800
            })
        });
        if (!res.ok) { const e = await res.json().catch(()=>({})); throw new Error(e.error?.message || 'Groq error ' + res.status); }
        const data = await res.json();
        return data.choices?.[0]?.message?.content || '';
    }

    throw new Error('Unknown provider: ' + provider);
}

async function fetchAIAnalysis(resultData) {
    const { userName, testTitle, correct, incorrect, unattempted, netScore, questions, answers } = resultData;
    const topicStats = {};
    (questions||[]).forEach(q => {
        if (!topicStats[q.topic]) topicStats[q.topic] = { total:0, correct:0 };
        topicStats[q.topic].total++;
        if (answers && answers[q.id] && answers[q.id].selectedAnswer === q.correctAnswer) topicStats[q.topic].correct++;
    });

    const systemPrompt = 'You are an elite CUET exam coach. Be concise, practical, and exam-focused. Format responses in clean HTML using only <div>, <strong>, <ul>, <li>, <p> tags.';
    const prompt = 'Analyze this CUET result for ' + userName + ':\nTest: ' + testTitle + '\nScore: ' + netScore + '\nCorrect: ' + correct + ', Wrong: ' + incorrect + ', Skipped: ' + unattempted + '\nTopics: ' + JSON.stringify(topicStats) + '\n\nProvide:\n1. 2-sentence tactical summary\n2. Top 3 score-booster tips\n3. 15-day study roadmap (Day 1-5, 6-10, 11-15)\n4. Predicted rank category';

    try {
        const text = await callAI(prompt, systemPrompt);
        if (!text) throw new Error('Empty response');
        return text;
    } catch(err) {
        if (err.message === 'NO_KEY') {
            return '<div style="background:#FFF8E1;border:1px solid #FFE082;border-radius:8px;padding:16px;font-size:13px;"><strong>⚠️ AI Analysis</strong><br>No API key configured yet. Admin needs to add a key at <code>/admin-login.html</code>.</div>';
        }
        return '<div style="background:#FFEBEE;border:1px solid #FFCDD2;border-radius:8px;padding:14px;font-size:13px;"><strong>⚠️ AI Unavailable</strong><br>' + err.message + '</div>';
    }
}
