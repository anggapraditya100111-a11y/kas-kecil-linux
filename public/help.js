function normalizeHelpText(value) {
  return String(value || '').normalize('NFKD').toLowerCase()
    .replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function findHelpTopics(articles, query = '', category = '') {
  const words = [...new Set(normalizeHelpText(query).split(' ').filter(Boolean))];
  const inCategory = articles.filter(article => !category || article.category === category);
  if (!words.length) return inCategory;
  return inCategory.map(article => {
    const title = normalizeHelpText(article.title);
    const keywords = normalizeHelpText(article.keywords);
    const text = normalizeHelpText([article.category, article.summary, ...(article.steps || [])].join(' '));
    const score = words.reduce((total, word) => {
      const weight = title.includes(word) ? 4 : keywords.includes(word) ? 2 : text.includes(word) ? 1 : 0;
      return !weight || total < 0 ? -1 : total + weight;
    }, 0);
    return { article, score };
  }).filter(item => item.score > 0).sort((a, b) => b.score - a.score).map(item => item.article);
}

async function renderHelp() {
  const page = document.getElementById('page');
  page.innerHTML = `<div class="help-shell">
    <div class="page-head"><div><h2>Pusat Bantuan</h2><p>Petunjuk penggunaan AXINDO Kas Kecil</p></div>
      <button type="button" class="btn btn-ghost" data-help-page="profile">Ke Akun</button></div>
    <div id="help-body"><p class="muted" role="status">Memuat panduan…</p></div>
  </div>`;
  const body = page.querySelector('#help-body');
  page.querySelector('[data-help-page]').addEventListener('click', () => openPage('profile'));
  let articles;
  try { ({ articles } = await api('/api/help', { timeoutMs: 10000 })); }
  catch (error) {
    if (state.currentPage !== 'help' || !body.isConnected || error.status === 401) return;
    body.innerHTML = `<div class="card"><p>${escapeHtml(error.message || 'Panduan belum bisa dimuat.')}</p>
      <button type="button" class="btn btn-primary" id="help-retry">Coba lagi</button></div>`;
    body.querySelector('#help-retry').addEventListener('click', () => openPage('help'));
    return;
  }
  if (state.currentPage !== 'help' || !body.isConnected) return;
  const categories = [...new Set(articles.map(article => article.category))];
  body.innerHTML = `
    <div class="card help-search-card">
      <p class="help-role"><span class="help-tag">${escapeHtml(roleLabel(state.user.role))}</span> Panduan sesuai izin akun Anda</p>
      <form id="help-search-form" class="help-search-form" role="search" aria-label="Pencarian di Help">
        <div class="help-search-field"><label for="help-query">Cari petunjuk</label>
          <input id="help-query" type="search" placeholder="Contoh: bukti foto atau saldo" autocomplete="off" maxlength="120"></div>
        <button class="btn btn-primary" type="submit">Cari</button>
        <button class="btn btn-ghost" id="help-clear" type="button" hidden>Reset</button>
        <div class="help-filter-field"><label for="help-category">Topik</label><select id="help-category">
          <option value="">Semua topik</option>${categories.map(category => `<option value="${escapeHtml(category)}">${escapeHtml(category)}</option>`).join('')}
        </select></div>
      </form>
    </div>
    <h3 id="help-list-heading" class="help-list-heading">Daftar panduan</h3>
    <p class="help-results-count muted" id="help-count" aria-live="polite"></p>
    <div id="help-results" class="help-results" aria-labelledby="help-list-heading"></div>`;
  const search = body.querySelector('#help-query');
  const filter = body.querySelector('#help-category');
  const clear = body.querySelector('#help-clear');
  const results = body.querySelector('#help-results');
  const count = body.querySelector('#help-count');
  const opened = new Set();

  function update(submitted = false) {
    const hasQuery = Boolean(search.value.trim());
    const matches = findHelpTopics(articles, search.value, filter.value);
    if (submitted && matches.length === 1 && (hasQuery || filter.value)) opened.add(matches[0].id);
    clear.hidden = !(hasQuery || filter.value);
    count.textContent = `${matches.length} panduan${hasQuery || filter.value ? ' ditemukan' : ' tersedia'}`;
    results.innerHTML = matches.length ? matches.map(article => {
      const target = article.page && pages.find(item => item.id === article.page);
      const action = target && allowedPage(target.id) ? `<button class="btn btn-ghost" type="button" data-help-page="${escapeHtml(target.id)}">Buka ${escapeHtml(target.label)}</button>` : '';
      return `<details class="help-article" data-help-topic="${escapeHtml(article.id)}"${opened.has(article.id) ? ' open' : ''}>
        <summary><span class="help-article-head"><span class="help-tag">${escapeHtml(article.category)}</span>
          <strong>${escapeHtml(article.title)}</strong><span class="muted">${escapeHtml(article.summary)}</span></span></summary>
        <div class="help-steps"><ol>${article.steps.map(step => `<li>${escapeHtml(step)}</li>`).join('')}</ol>${action}</div>
      </details>`;
    }).join('') : '<div class="card help-empty"><h4>Tidak ada panduan yang cocok.</h4><p>Coba kata yang lebih singkat atau pilih Semua topik.</p></div>';
    results.querySelectorAll('[data-help-topic]').forEach(item => item.addEventListener('toggle', () => {
      if (!item.isConnected) return;
      if (item.open) opened.add(item.dataset.helpTopic); else opened.delete(item.dataset.helpTopic);
    }));
  }
  results.addEventListener('click', event => {
    const button = event.target.closest('button[data-help-page]');
    if (button) openPage(button.dataset.helpPage);
  });
  body.querySelector('#help-search-form').addEventListener('submit', event => { event.preventDefault(); update(true); });
  search.addEventListener('input', () => update());
  filter.addEventListener('change', () => update());
  clear.addEventListener('click', () => { search.value = ''; filter.value = ''; update(); search.focus(); });
  update();
}

if (typeof module !== 'undefined' && module.exports) module.exports = { findHelpTopics };
