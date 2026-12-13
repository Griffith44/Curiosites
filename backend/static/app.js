/* ===== Sandbox Platform - frontend SPA ===== */
const API = "";
let token = localStorage.getItem("token") || null;
let user = JSON.parse(localStorage.getItem("user") || "null");

const $app = document.getElementById("app");

// ---------- utilitaires ----------
function toast(msg, kind = "") {
  const t = document.createElement("div");
  t.className = "toast " + kind;
  t.textContent = msg;
  document.getElementById("toasts").appendChild(t);
  setTimeout(() => t.remove(), 3500);
}

async function api(path, opts = {}) {
  const res = await fetch(API + path, {
    ...opts,
    headers: {
      ...(opts.body instanceof FormData ? {} : { "Content-Type": "application/json" }),
      ...(token ? { Authorization: "Bearer " + token } : {}),
      ...(opts.headers || {}),
    },
  });
  if (res.status === 401) { logout(); throw new Error("Session expirée"); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.detail || "Erreur " + res.status);
  return data;
}

function h(html) { const d = document.createElement("div"); d.innerHTML = html.trim(); return d.firstChild; }

// ---------- auth ----------
function renderAuth(mode = "login") {
  const isLogin = mode === "login";
  $app.innerHTML = `
  <div class="auth-wrap">
    <div class="auth-card">
      <div class="auth-logo"><div class="logo-mark">S</div></div>
      <h1 style="text-align:center;font-size:24px;margin-bottom:6px">Sandbox Platform</h1>
      <p class="auth-sub">${isLogin ? "Connectez-vous à votre espace" : "Créez votre compte en 30 secondes"}</p>
      <form id="auth-form" class="card">
        ${isLogin ? "" : `<div><label>Nom</label><input class="input" name="name" placeholder="Jean Dupont" autocomplete="name"></div>`}
        <div><label>Email</label><input class="input" name="email" type="email" required placeholder="vous@exemple.fr" autocomplete="email"></div>
        <div><label>Mot de passe</label><input class="input" name="password" type="password" required minlength="8" placeholder="8 caractères minimum" autocomplete="${isLogin ? "current-password" : "new-password"}"></div>
        <div class="auth-error" id="auth-error"></div>
        <button class="btn btn-primary" type="submit" style="justify-content:center">${isLogin ? "Se connecter" : "Créer mon compte"}</button>
      </form>
      <div class="auth-switch">
        ${isLogin ? 'Pas encore de compte ? <a href="#" id="switch">S\'inscrire</a>' : 'Déjà inscrit ? <a href="#" id="switch">Se connecter</a>'}
      </div>
      <p class="auth-sub" style="margin-top:22px;font-size:12px">🔒 Le premier compte créé devient administrateur.</p>
    </div>
  </div>`;
  document.getElementById("switch").onclick = (e) => { e.preventDefault(); renderAuth(isLogin ? "register" : "login"); };
  document.getElementById("auth-form").onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const body = { email: fd.get("email"), password: fd.get("password") };
    if (!isLogin) body.name = fd.get("name");
    try {
      const res = await api("/api/auth/" + (isLogin ? "login" : "register"), { method: "POST", body: JSON.stringify(body) });
      token = res.token; user = res.user;
      localStorage.setItem("token", token);
      localStorage.setItem("user", JSON.stringify(user));
      renderShell("dashboard");
    } catch (err) { document.getElementById("auth-error").textContent = err.message; }
  };
}

function logout() {
  token = null; user = null;
  localStorage.removeItem("token"); localStorage.removeItem("user");
  renderAuth("login");
}

// ---------- shell + navigation ----------
const PAGES = [
  { id: "dashboard", label: "Tableau de bord", icon: "◧" },
  { id: "sandbox", label: "Ma sandbox", icon: "▤" },
  { id: "copilot", label: "Copilot", icon: "✦" },
  { id: "tutorials", label: "Tutoriels", icon: "◈" },
  { id: "faq", label: "FAQ", icon: "?" },
];

function renderShell(page, params) {
  const nav = PAGES.map(p => `
    <button class="nav-item ${p.id === page ? "active" : ""}" data-page="${p.id}">${p.icon} ${p.label}</button>
  `).join("") + (user.role === "admin" ? `
    <button class="nav-item ${page === "admin" ? "active" : ""}" data-page="admin">⚙ Admin</button>` : "");
  $app.innerHTML = `
  <div class="shell">
    <aside class="sidebar">
      <div class="brand"><div class="logo-mark">S</div><b>Sandbox</b></div>
      <nav class="nav">${nav}</nav>
      <div class="user-box">
        <div class="avatar">${(user.name || user.email)[0].toUpperCase()}</div>
        <div style="flex:1;overflow:hidden">
          <div style="font-size:13px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${user.name}</div>
          <div style="font-size:11px" class="muted">${user.role === "admin" ? '<span class="badge badge-admin">Admin</span>' : user.email}</div>
        </div>
        <button class="btn btn-ghost btn-sm" id="logout-btn" title="Déconnexion">⏻</button>
      </div>
    </aside>
    <main class="main" id="main"></main>
  </div>`;
  document.querySelectorAll(".nav-item").forEach(b => b.onclick = () => renderShell(b.dataset.page));
  document.getElementById("logout-btn").onclick = logout;
  const main = document.getElementById("main");
  ({ dashboard: pageDashboard, sandbox: pageSandbox, copilot: pageCopilot, tutorials: pageTutorials, faq: pageFaq, admin: pageAdmin }[page] || pageDashboard)(main, params);
}

// ---------- tableau de bord ----------
async function pageDashboard(main) {
  main.innerHTML = `<h2 class="page-title">Bonjour ${user.name} 👋</h2>
  <p class="page-sub">Voici l'état de votre espace personnel.</p>
  <div class="stats" id="dash-stats"><div class="card muted">Chargement…</div></div>
  <div class="card">
    <h3 style="margin-bottom:12px;font-size:16px">Démarrage rapide</h3>
    <ol class="muted" style="line-height:2;margin-left:20px">
      <li>Importez un fichier HTML dans <b>Ma sandbox</b> pour charger une web app.</li>
      <li>Utilisez <b>Copilot</b> pour générer ou corriger du code depuis l'interface.</li>
      <li>Consultez les <b>Tutoriels</b> pour des exemples prêts à l'emploi.</li>
    </ol>
  </div>`;
  try {
    const files = await api("/api/sandbox/files");
    const apps = files.filter(f => f.is_app).length;
    document.getElementById("dash-stats").innerHTML = `
      <div class="card"><div class="stat-label">Fichiers importés</div><div class="stat-value">${files.length}</div></div>
      <div class="card"><div class="stat-label">Web apps chargées</div><div class="stat-value">${apps}</div></div>
      <div class="card"><div class="stat-label">Stockage utilisé</div><div class="stat-value">${(files.reduce((s, f) => s + f.size, 0) / 1024).toFixed(0)} Ko</div></div>`;
  } catch (e) { document.getElementById("dash-stats").innerHTML = `<div class="card muted">${e.message}</div>`; }
}

// ---------- sandbox ----------
function fmtSize(n) { return n > 1e6 ? (n / 1e6).toFixed(1) + " Mo" : (n / 1024).toFixed(1) + " Ko"; }
function iconFor(name) {
  const e = name.split(".").pop().toLowerCase();
  return { html: "🌐", htm: "🌐", css: "🎨", js: "⚡", json: "🧾", svg: "🖼", png: "🖼", jpg: "🖼", jpeg: "🖼", gif: "🖼", webp: "🖼", md: "📝", txt: "📄", csv: "📊" }[e] || "📦";
}

async function pageSandbox(main) {
  main.innerHTML = `
    <h2 class="page-title">Ma sandbox</h2>
    <p class="page-sub">Importez vos fichiers pour charger vos web apps. Chaque fichier est isolé dans votre espace privé.</p>
    <div class="dropzone" id="dropzone">
      <div style="font-size:34px;margin-bottom:10px">⬆</div>
      <b>Glissez vos fichiers ici</b> ou cliquez pour parcourir<br>
      <span class="muted">HTML, CSS, JS, images… 20 Mo max par fichier</span>
      <input type="file" id="file-input" multiple class="hidden">
    </div>
    <div class="card" id="file-list" style="padding:8px 6px"><div class="muted" style="padding:14px">Chargement…</div></div>`;
  const dz = document.getElementById("dropzone");
  const fi = document.getElementById("file-input");
  dz.onclick = () => fi.click();
  dz.ondragover = (e) => { e.preventDefault(); dz.classList.add("drag"); };
  dz.ondragleave = () => dz.classList.remove("drag");
  dz.ondrop = (e) => { e.preventDefault(); dz.classList.remove("drag"); uploadFiles(e.dataTransfer.files); };
  fi.onchange = () => uploadFiles(fi.files);

  async function uploadFiles(files) {
    for (const f of files) {
      const fd = new FormData();
      fd.append("file", f);
      try { await api("/api/sandbox/upload", { method: "POST", body: fd }); toast(`${f.name} importé ✓`, "ok"); }
      catch (e) { toast(e.message, "error"); }
    }
    loadFiles();
  }

  async function loadFiles() {
    const list = document.getElementById("file-list");
    try {
      const files = await api("/api/sandbox/files");
      if (!files.length) { list.innerHTML = `<div class="muted" style="padding:14px">Aucun fichier. Importez votre première web app ci-dessus !</div>`; return; }
      list.innerHTML = files.map(f => `
        <div class="file-row">
          <div class="file-icon">${iconFor(f.filename)}</div>
          <div class="file-name">${f.filename} ${f.is_app ? '<span class="badge badge-ok">app</span>' : ""}</div>
          <div class="file-meta">${fmtSize(f.size)} · ${new Date(f.uploaded_at).toLocaleString("fr-FR")}</div>
          ${f.is_app ? `<button class="btn btn-primary btn-sm" data-run="${f.id}">▶ Lancer</button>` : ""}
          <button class="btn btn-danger btn-sm" data-del="${f.id}">Supprimer</button>
        </div>`).join("");
      list.querySelectorAll("[data-run]").forEach(b => b.onclick = () => runApp(b.dataset.run, files.find(f => f.id === b.dataset.run).filename));
      list.querySelectorAll("[data-del]").forEach(b => b.onclick = async () => {
        await api("/api/sandbox/files/" + b.dataset.del, { method: "DELETE" });
        toast("Fichier supprimé", "ok"); loadFiles();
      });
    } catch (e) { list.innerHTML = `<div class="muted" style="padding:14px">${e.message}</div>`; }
  }
  loadFiles();
}

function runApp(fileId, name) {
  const bg = h(`<div class="modal-bg"><div class="modal">
    <div class="modal-head"><b>🌐 ${name}</b><button class="btn btn-ghost btn-sm">✕ Fermer</button></div>
    <iframe></iframe>
  </div></div>`);
  bg.querySelector("button").onclick = () => bg.remove();
  $app.appendChild(bg);
  const iframe = bg.querySelector("iframe");
  iframe.src = "/api/sandbox/apps/" + fileId + "?t=" + encodeURIComponent(token);
}

// ---------- copilot ----------
const PROMPTS = [
  "Génère une page HTML avec un compte à rebours animé",
  "Corrige ce code JS : setTimeout(console.log('x'), 100)",
  "Crée un formulaire de contact stylé en CSS moderne",
  "Explique la différence entre let et var",
];
let chatHistory = [];

async function pageCopilot(main) {
  main.innerHTML = `
    <h2 class="page-title">Copilot</h2>
    <p class="page-sub">Votre assistant IA, directement dans l'interface.</p>
    <div class="copilot-grid">
      <div class="card chat-window">
        <div class="chat-msgs" id="chat-msgs">
          <div class="msg bot">Bonjour ${user.name} ! Posez-moi vos questions de code, ou choisissez une suggestion à droite.</div>
        </div>
        <div class="chat-input">
          <input class="input" id="chat-input" placeholder="Posez votre question à Copilot…">
          <button class="btn btn-primary" id="chat-send">Envoyer</button>
        </div>
      </div>
      <div>
        <div class="card" style="margin-bottom:16px">
          <b style="font-size:14px">Suggestions</b>
          <div class="mt">${PROMPTS.map((p, i) => `<button class="prompt-chip" data-p="${i}">${p}</button>`).join("")}</div>
        </div>
        <div class="card muted" style="font-size:13px;line-height:1.6">
          💡 Copilot est appelé via l'API sécurisée du serveur. Votre clé d'API reste côté serveur et n'est jamais exposée au navigateur.
        </div>
      </div>
    </div>`;
  const msgs = document.getElementById("chat-msgs");
  const input = document.getElementById("chat-input");
  input.focus();
  const send = async () => {
    const q = input.value.trim(); if (!q) return;
    input.value = "";
    msgs.appendChild(h(`<div class="msg user"></div>`)).textContent = q;
    const waiting = h(`<div class="msg bot">…</div>`); msgs.appendChild(waiting);
    chatHistory.push({ role: "user", content: q });
    try {
      const res = await api("/api/copilot/chat", { method: "POST", body: JSON.stringify({ messages: chatHistory.slice(-12) }) });
      chatHistory.push({ role: "assistant", content: res.reply });
      waiting.textContent = res.reply;
    } catch (e) { waiting.textContent = "Erreur : " + e.message; }
    msgs.scrollTop = msgs.scrollHeight;
  };
  document.getElementById("chat-send").onclick = send;
  input.onkeydown = (e) => { if (e.key === "Enter") send(); };
  document.querySelectorAll("[data-p]").forEach(b => b.onclick = () => { input.value = PROMPTS[b.dataset.p]; send(); });
}

// ---------- tutoriels ----------
const TUTORIALS = [
  { tag: "Débutant", title: "Charger votre première web app", steps: [
    "Préparez un fichier index.html autonome (CSS et JS inclus dedans).",
    "Allez dans Ma sandbox et glissez le fichier dans la zone d'import.",
    "Cliquez sur ▶ Lancer : votre app s'ouvre dans une fenêtre sécurisée.",
    "Pour mettre à jour, supprimez l'ancien fichier puis réimportez le nouveau.",
  ]},
  { tag: "Débutant", title: "Structurer un projet multi-fichiers", steps: [
    "Importez d'abord vos fichiers CSS/JS et images.",
    "Dans votre HTML, référez-vous aux fichiers par leur nom exact.",
    "Astuce : pour un projet complexe, regroupez tout dans un seul fichier HTML.",
  ]},
  { tag: "Intermédiaire", title: "Générer du code avec Copilot", steps: [
    "Ouvrez la page Copilot depuis la barre latérale.",
    "Décrivez précisément ce que vous voulez : « une calculatrice en HTML/CSS/JS avec un thème sombre ».",
    "Copiez la réponse, sauvegardez-la comme fichier .html sur votre ordinateur.",
    "Importez-le dans votre sandbox et lancez-le.",
  ]},
  { tag: "Intermédiaire", title: "Utiliser une API publique dans votre app", steps: [
    "Dans votre HTML, utilisez fetch() vers une API publique (météo, Wikipedia…).",
    "Attention au CORS : préférez des API qui l'autorisent explicitement.",
    "Affichez les données dans le DOM avec document.createElement.",
  ]},
  { tag: "Avancé", title: "Exemples d'apps à essayer", steps: [
    "Todo-list avec localStorage pour la persistance.",
    "Jeu de memory en JavaScript vanilla et grille CSS.",
    "Dashboard météo avec fetch d'une API gratuite.",
    "Portfolio personnel responsive.",
  ]},
  { tag: "Avancé", title: "Bonnes pratiques de sécurité", steps: [
    "N'incluez jamais de clé d'API dans un fichier de votre sandbox.",
    "Faites confiance au serveur pour les appels sensibles (comme Copilot).",
    "Échappez toujours les entrées utilisateur pour éviter le XSS.",
  ]},
];

function pageTutorials(main) {
  main.innerHTML = `
    <h2 class="page-title">Tutoriels & exemples</h2>
    <p class="page-sub">Apprenez à tirer le meilleur de votre sandbox, pas à pas.</p>
    <div class="tut-grid">
      ${TUTORIALS.map(t => `
        <div class="tut-card">
          <span class="tut-tag">${t.tag}</span>
          <h3>${t.title}</h3>
          <ol>${t.steps.map(s => `<li>${s}</li>`).join("")}</ol>
        </div>`).join("")}
    </div>`;
}

// ---------- FAQ ----------
const FAQ = [
  ["Qu'est-ce que la sandbox personnelle ?", "C'est un espace de stockage privé et isolé sur le serveur, propre à votre compte. Chaque utilisateur ne peut voir et lancer que ses propres fichiers ; les autres comptes n'y ont aucun accès."],
  ["Quels types de fichiers puis-je importer ?", "HTML, CSS, JavaScript, JSON, SVG, images (PNG, JPG, GIF, WebP), polices (WOFF/WOFF2), texte, Markdown et CSV. La taille maximale est de 20 Mo par fichier."],
  ["Comment fonctionne l'intégration de Copilot ?", "L'interface envoie votre question à l'API du serveur, qui la transmet à Copilot avec la clé d'API. La clé est stockée uniquement dans l'environnement du serveur et n'est jamais envoyée au navigateur."],
  ["Mes fichiers sont-ils visibles par les autres utilisateurs ?", "Non. Les fichiers sont stockés dans des dossiers séparés par utilisateur et l'API vérifie votre identité à chaque requête. Un utilisateur ne peut jamais accéder à la sandbox d'un autre."],
  ["Qui peut accéder au panneau administrateur ?", "Uniquement les comptes avec le rôle « admin ». Le premier compte créé sur une installation devient automatiquement administrateur ; il peut ensuite promouvoir d'autres utilisateurs depuis le panneau."],
  ["Comment changer mon mot de passe ?", "Contactez un administrateur qui pourra désactiver puis recréer votre compte, ou utilisez la fonction de réinitialisation si votre administrateur l'a activée. Les mots de passe sont hachés (PBKDF2) : personne ne peut les lire."],
  ["Puis-je supprimer mes données ?", "Oui. Supprimer un fichier dans votre sandbox l'efface définitivement du serveur. Un administrateur peut également supprimer l'intégralité d'un compte et de ses fichiers depuis le panneau admin."],
  ["Quelles sont les limites de l'application ?", "20 Mo par fichier, 60 requêtes API par minute et par IP, et un délai d'expiration de session de 12 heures. Ces limites sont configurables par le serveur."],
];

function pageFaq(main) {
  main.innerHTML = `
    <h2 class="page-title">FAQ</h2>
    <p class="page-sub">Les réponses aux questions les plus fréquentes.</p>
    <div id="faq-list"></div>`;
  const list = document.getElementById("faq-list");
  list.innerHTML = FAQ.map(([q, a], i) => `
    <div class="faq-item">
      <button class="faq-q" data-i="${i}">${q}<span>▾</span></button>
      <div class="faq-a hidden">${a}</div>
    </div>`).join("");
  list.querySelectorAll(".faq-q").forEach(b => b.onclick = () => {
    const a = b.nextElementSibling;
    a.classList.toggle("hidden");
    b.querySelector("span").textContent = a.classList.contains("hidden") ? "▾" : "▴";
  });
}

// ---------- admin ----------
async function pageAdmin(main) {
  if (user.role !== "admin") { main.innerHTML = `<p class="muted">Accès refusé.</p>`; return; }
  main.innerHTML = `
    <h2 class="page-title">Panneau administrateur</h2>
    <p class="page-sub">Gestion des utilisateurs, du stockage et des journaux du serveur.</p>
    <div class="stats" id="admin-stats"><div class="card muted">Chargement…</div></div>
    <div class="card" style="margin-bottom:20px">
      <h3 style="font-size:16px;margin-bottom:14px">Utilisateurs</h3>
      <div style="overflow-x:auto"><table id="users-table"></table></div>
    </div>
    <div class="card">
      <div class="row" style="justify-content:space-between;margin-bottom:14px">
        <h3 style="font-size:16px">Journaux d'activité</h3>
        <button class="btn btn-danger btn-sm" id="clear-logs">Vider</button>
      </div>
      <div style="overflow-x:auto;max-height:300px;overflow-y:auto"><table id="logs-table"></table></div>
    </div>`;
  try {
    const stats = await api("/api/admin/stats");
    document.getElementById("admin-stats").innerHTML = `
      <div class="card"><div class="stat-label">Utilisateurs</div><div class="stat-value">${stats.users}</div></div>
      <div class="card"><div class="stat-label">Fichiers</div><div class="stat-value">${stats.files}</div></div>
      <div class="card"><div class="stat-label">Stockage</div><div class="stat-value">${(stats.storage_bytes / 1e6).toFixed(1)} Mo</div></div>
      <div class="card"><div class="stat-label">Événements loggés</div><div class="stat-value">${stats.log_entries}</div></div>`;
  } catch (e) { document.getElementById("admin-stats").innerHTML = `<div class="card muted">${e.message}</div>`; }

  try {
    const users = await api("/api/admin/users");
    document.getElementById("users-table").innerHTML = `
      <thead><tr><th>Nom</th><th>Email</th><th>Rôle</th><th>Fichiers</th><th>Statut</th><th>Actions</th></tr></thead>
      <tbody>${users.map(u => `
        <tr>
          <td><b>${u.name}</b></td><td>${u.email}</td>
          <td>${u.role === "admin" ? '<span class="badge badge-admin">admin</span>' : "user"}</td>
          <td>${u.file_count}</td>
          <td>${u.is_active ? '<span class="badge badge-ok">actif</span>' : '<span class="badge badge-off">désactivé</span>'}</td>
          <td>
            <button class="btn btn-ghost btn-sm" data-toggle="${u.id}" ${u.id === user.id ? "disabled" : ""}>${u.is_active ? "Désactiver" : "Activer"}</button>
            <button class="btn btn-ghost btn-sm" data-role="${u.id}" ${u.id === user.id ? "disabled" : ""}>${u.role === "admin" ? "→ user" : "→ admin"}</button>
          </td>
        </tr>`).join("")}</tbody>`;
    document.querySelectorAll("[data-toggle]").forEach(b => b.onclick = async () => {
      await api(`/api/admin/users/${b.dataset.toggle}/toggle`, { method: "POST" }); pageAdmin(main);
    });
    document.querySelectorAll("[data-role]").forEach(b => b.onclick = async () => {
      const newRole = b.textContent.includes("user") ? "user" : "admin";
      await api(`/api/admin/users/${b.dataset.role}/role?role=${newRole}`, { method: "POST" }); pageAdmin(main);
    });
  } catch (e) { toast(e.message, "error"); }

  try {
    const logs = await api("/api/admin/logs");
    document.getElementById("logs-table").innerHTML = `
      <thead><tr><th>Date</th><th>Utilisateur</th><th>Action</th><th>Détail</th></tr></thead>
      <tbody>${logs.map(l => `<tr><td class="muted">${new Date(l.created_at).toLocaleString("fr-FR")}</td><td>${l.email || "—"}</td><td><b>${l.action}</b></td><td class="muted">${l.detail || ""}</td></tr>`).join("")}</tbody>`;
  } catch (e) { /* ignoré */ }
  const cl = document.getElementById("clear-logs");
  if (cl) cl.onclick = async () => { await api("/api/admin/logs", { method: "DELETE" }); pageAdmin(main); };
}

// ---------- démarrage ----------
if (token && user) {
  api("/api/me").then(u => { user = u; localStorage.setItem("user", JSON.stringify(u)); renderShell("dashboard"); })
    .catch(() => logout());
} else renderAuth("login");
