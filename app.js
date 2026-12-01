/* app.js — Vellum Reader Engine, Gestures, TTS, Search & Shelf Controller */

pdfjsLib.GlobalWorkerOptions.workerSrc =
  'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

(() => {
  let state = VellumDB.loadState();
  let currentFilter = 'all';
  let activeBook = null;
  let pdfDoc = null;
  let currentPage = 1;
  let totalPages = 1;
  let readMode = 'flip'; // 'flip' | 'slide' | 'scroll'
  let zoomScale = 1.0;
  let autoTimer = null;
  let autoSecondsLeft = 0;
  let isSpeaking = false;
  let wakeLock = null;
  let audioCtx = null;
  const pageTextCache = {};

  const $ = (id) => document.getElementById(id);

  function showToast(msg) {
    const t = $('toast');
    t.textContent = msg;
    t.classList.remove('hidden');
    clearTimeout(t._timer);
    t._timer = setTimeout(() => t.classList.add('hidden'), 2600);
  }

  function getUser() {
    return state.users[state.currentUserId] || null;
  }

  function persist() {
    VellumDB.saveState(state);
  }

  /* ================= THEME ENGINE ================= */
  const THEME_META_COLORS = {
    light: '#f6f7f9',
    cream: '#f4ecd8',
    sage: '#e5ede6',
    dusk: '#232734',
    dark: '#141519',
    oled: '#000000'
  };

  function applyTheme(theme) {
    state.theme = theme;
    document.documentElement.setAttribute('data-theme', theme);
    $('metaThemeColor').setAttribute('content', THEME_META_COLORS[theme] || '#f4ecd8');
    document.querySelectorAll('.theme-dot').forEach((dot) => {
      dot.classList.toggle('active', dot.dataset.themeVal === theme);
    });
    persist();
  }

  document.querySelectorAll('.theme-dot').forEach((dot) => {
    dot.addEventListener('click', () => applyTheme(dot.dataset.themeVal));
  });

  /* ================= PAPER FLIP SOUND ================= */
  function playFlipSound() {
    if (!state.soundEnabled) return;
    try {
      if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const duration = 0.14;
      const bufferSize = audioCtx.sampleRate * duration;
      const buffer = audioCtx.createBuffer(1, bufferSize, audioCtx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bufferSize * 0.35));
      }
      const noise = audioCtx.createBufferSource();
      noise.buffer = buffer;

      const filter = audioCtx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 1100;

      const gain = audioCtx.createGain();
      gain.gain.value = 0.16;

      noise.connect(filter);
      filter.connect(gain);
      gain.connect(audioCtx.destination);
      noise.start();
    } catch {}
  }

  /* ================= AUTHENTICATION ================= */
  document.querySelectorAll('[data-auth-tab]').forEach((tab) => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('[data-auth-tab]').forEach((t) => t.classList.remove('active'));
      tab.classList.add('active');
      const isLogin = tab.dataset.authTab === 'login';
      $('loginForm').classList.toggle('hidden', !isLogin);
      $('registerForm').classList.toggle('hidden', isLogin);
    });
  });

  let selectedRegAvatar = '🦉';
  $('regAvatarPicker').querySelectorAll('.avatar-opt').forEach((btn) => {
    btn.addEventListener('click', () => {
      $('regAvatarPicker').querySelectorAll('.avatar-opt').forEach((b) => b.classList.remove('selected'));
      btn.classList.add('selected');
      selectedRegAvatar = btn.dataset.avatar;
    });
  });

  $('loginForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const u = $('loginUsername').value.trim().toLowerCase();
    const p = $('loginPassword').value;
    const found = Object.values(state.users).find((usr) => usr.username.toLowerCase() === u && usr.password === p);
    if (!found) return showToast('Invalid username or password');
    state.currentUserId = found.id;
    persist();
    enterApp();
  });

  $('registerForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('regName').value.trim();
    const username = $('regUsername').value.trim();
    const password = $('regPassword').value;
    const dailyGoal = Math.max(1, parseInt($('regGoal').value, 10) || 20);
    if (Object.values(state.users).some((u) => u.username.toLowerCase() === username.toLowerCase())) {
      return showToast('Username already exists');
    }
    const id = 'user_' + Date.now();
    state.users[id] = {
      id,
      username,
      password,
      name,
      avatar: selectedRegAvatar,
      bio: 'Building a daily reading habit.',
      dailyGoal,
      dailyLog: {},
      books: []
    };
    state.currentUserId = id;
    persist();
    enterApp();
    showToast(`Welcome to Vellum, ${name}!`);
  });

  $('guestBtn').addEventListener('click', () => {
    state.currentUserId = 'guest';
    persist();
    enterApp();
  });

  $('logoutBtn').addEventListener('click', () => {
    stopAutoRead();
    stopTTS();
    state.currentUserId = null;
    persist();
    $('appShell').classList.add('hidden');
    $('authView').classList.remove('hidden');
  });

  /* ================= NAVIGATION ================= */
  function switchView(viewName) {
    document.querySelectorAll('.nav-pill').forEach((p) => {
      p.classList.toggle('active', p.dataset.nav === viewName);
    });
    $('libraryView').classList.toggle('hidden', viewName !== 'library');
    $('profileView').classList.toggle('hidden', viewName !== 'profile');
    if (viewName === 'profile') renderProfile();
    if (viewName === 'library') renderLibrary();
  }

  document.querySelectorAll('.nav-pill').forEach((pill) => {
    pill.addEventListener('click', () => switchView(pill.dataset.nav));
  });
  $('navProfileChip').addEventListener('click', () => switchView('profile'));

  function enterApp() {
    const user = getUser();
    if (!user) return;
    $('authView').classList.add('hidden');
    $('appShell').classList.remove('hidden');
    $('navAvatar').textContent = user.avatar;
    $('navUserName').textContent = user.name;
    $('heroName').textContent = user.name;
    switchView('library');
  }

  /* ================= STREAK & DAILY GOAL ================= */
  function calculateStreak(dailyLog) {
    let streak = 0;
    const d = new Date();
    const todayKey = d.toISOString().slice(0, 10);
    if (!dailyLog[todayKey]) d.setDate(d.getDate() - 1);
    while (true) {
      const key = d.toISOString().slice(0, 10);
      if (dailyLog[key] && dailyLog[key] > 0) {
        streak++;
        d.setDate(d.getDate() - 1);
      } else {
        break;
      }
    }
    return streak;
  }

  function recordPagesRead(count) {
    const user = getUser();
    if (!user || count <= 0) return;
    const today = VellumDB.getTodayKey();
    user.dailyLog[today] = (user.dailyLog[today] || 0) + count;
    persist();
  }

  /* ================= PDF UPLOAD & LIBRARY ================= */
  $('addPdfBtn').addEventListener('click', () => $('pdfFileInput').click());
  $('dropzone').addEventListener('click', () => $('pdfFileInput').click());

  $('dropzone').addEventListener('dragover', (e) => {
    e.preventDefault();
    $('dropzone').classList.add('dragover');
  });
  $('dropzone').addEventListener('dragleave', () => $('dropzone').classList.remove('dragover'));
  $('dropzone').addEventListener('drop', (e) => {
    e.preventDefault();
    $('dropzone').classList.remove('dragover');
    handlePdfFiles(e.dataTransfer.files);
  });
  $('pdfFileInput').addEventListener('change', (e) => {
    handlePdfFiles(e.target.files);
    e.target.value = '';
  });

  async function handlePdfFiles(fileList) {
    const user = getUser();
    if (!user) return;
    const files = Array.from(fileList).filter((f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf'));
    if (!files.length) return showToast('Please choose valid PDF files.');

    showToast(`Importing ${files.length} PDF(s)...`);

    for (const file of files) {
      try {
        const buffer = await file.arrayBuffer();
        const id = 'book_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
        await VellumDB.savePdfBinary(id, buffer);

        const loadingTask = pdfjsLib.getDocument({ data: buffer.slice(0) });
        const doc = await loadingTask.promise;
        const page = await doc.getPage(1);
        const viewport = page.getViewport({ scale: 0.55 });
        const canvas = document.createElement('canvas');
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
        const coverDataUrl = canvas.toDataURL('image/jpeg', 0.78);

        user.books.unshift({
          id,
          title: file.name.replace(/\.pdf$/i, ''),
          totalPages: doc.numPages,
          currentPage: 1,
          furthestPage: 1,
          finished: false,
          cover: coverDataUrl,
          bookmarks: [],
          addedAt: Date.now(),
          lastReadAt: Date.now()
        });
      } catch (err) {
        console.error(err);
        showToast(`Failed to import ${file.name}`);
      }
    }

    persist();
    renderLibrary();
    showToast('Book(s) saved permanently offline!');
  }

  document.querySelectorAll('[data-filter]').forEach((chip) => {
    chip.addEventListener('click', () => {
      document.querySelectorAll('[data-filter]').forEach((c) => c.classList.remove('active'));
      chip.classList.add('active');
      currentFilter = chip.dataset.filter;
      renderLibrary();
    });
  });

  $('librarySearch').addEventListener('input', renderLibrary);
  $('librarySort').addEventListener('change', renderLibrary);

  function renderLibrary() {
    const user = getUser();
    if (!user) return;

    const today = VellumDB.getTodayKey();
    const todayRead = user.dailyLog[today] || 0;
    const goal = user.dailyGoal || 20;
    $('todayPages').textContent = todayRead;
    $('goalPages').textContent = goal;
    $('goalBar').style.width = Math.min(100, Math.round((todayRead / goal) * 100)) + '%';
    $('streakBadge').textContent = `🔥 ${calculateStreak(user.dailyLog)} day streak`;

    const all = user.books;
    const reading = all.filter((b) => !b.finished && b.furthestPage > 1);
    const finished = all.filter((b) => b.finished || b.furthestPage >= b.totalPages);
    const unread = all.filter((b) => !b.finished && b.furthestPage <= 1);

    $('countAll').textContent = all.length;
    $('countReading').textContent = reading.length;
    $('countFinished').textContent = finished.length;
    $('countUnread').textContent = unread.length;

    // Continue Reading Hero
    const latest = [...all].sort((a, b) => (b.lastReadAt || 0) - (a.lastReadAt || 0))[0];
    if (latest) {
      $('continueBanner').classList.remove('hidden');
      $('continueCover').src = latest.cover || '';
      $('continueTitle').textContent = latest.title;
      const pct = Math.round((latest.currentPage / latest.totalPages) * 100);
      $('continueMeta').textContent = `Page ${latest.currentPage} of ${latest.totalPages} • ${pct}% complete • ${latest.bookmarks.length} bookmarks`;
      $('continueProgress').style.width = pct + '%';
      $('continueResumeBtn').onclick = () => openBook(latest.id);
    } else {
      $('continueBanner').classList.add('hidden');
    }

    // Filter + Search + Sort
    let filtered = all;
    if (currentFilter === 'reading') filtered = reading;
    if (currentFilter === 'finished') filtered = finished;
    if (currentFilter === 'unread') filtered = unread;

    const q = $('librarySearch').value.trim().toLowerCase();
    if (q) filtered = filtered.filter((b) => b.title.toLowerCase().includes(q));

    const sortBy = $('librarySort').value;
    filtered = [...filtered].sort((a, b) => {
      if (sortBy === 'title') return a.title.localeCompare(b.title);
      if (sortBy === 'added') return (b.addedAt || 0) - (a.addedAt || 0);
      if (sortBy === 'progress') return (b.currentPage / b.totalPages) - (a.currentPage / a.totalPages);
      return (b.lastReadAt || 0) - (a.lastReadAt || 0);
    });

    const grid = $('booksGrid');
    grid.innerHTML = '';
    $('emptyShelf').classList.toggle('hidden', filtered.length > 0);

    filtered.forEach((book) => {
      const pct = Math.round((book.currentPage / book.totalPages) * 100);
      const isDone = book.finished || book.furthestPage >= book.totalPages;
      const card = document.createElement('div');
      card.className = 'book-card';
      card.innerHTML = `
        <div class="book-cover-wrap">
          <span class="book-badge">${isDone ? '✓ Finished' : pct + '%'}</span>
          <img src="${book.cover || ''}" alt="${book.title}" />
        </div>
        <div class="book-body">
          <div class="book-title" title="${book.title}">${book.title}</div>
          <div class="book-meta">
            <span>Pg ${book.currentPage} / ${book.totalPages}</span>
            <span>🔖 ${book.bookmarks.length}</span>
          </div>
          <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
          <div class="book-actions">
            <button class="btn btn-primary btn-sm" style="flex:1;" data-open="${book.id}">Read</button>
            <button class="btn btn-sm" data-done="${book.id}" title="Toggle Finished">${isDone ? '↺' : '✓'}</button>
            <button class="btn btn-sm btn-danger" data-del="${book.id}" title="Delete Book">🗑️</button>
          </div>
        </div>
      `;
      card.querySelector('.book-cover-wrap').onclick = () => openBook(book.id);
      card.querySelector('[data-open]').onclick = () => openBook(book.id);
      card.querySelector('[data-done]').onclick = () => {
        book.finished = !isDone;
        persist();
        renderLibrary();
      };
      card.querySelector('[data-del]').onclick = async () => {
        if (!confirm(`Delete "${book.title}" permanently?`)) return;
        await VellumDB.deletePdfBinary(book.id);
        user.books = user.books.filter((b) => b.id !== book.id);
        persist();
        renderLibrary();
        showToast('Book removed from library');
      };
      grid.appendChild(card);
    });
  }

  /* ================= PROFILE, HEATMAP & BACKUP ================= */
  function renderProfile() {
    const user = getUser();
    if (!user) return;
    $('profName').value = user.name;
    $('profBio').value = user.bio || '';
    $('profGoal').value = user.dailyGoal || 20;

    $('profileAvatarPicker').querySelectorAll('.avatar-opt').forEach((btn) => {
      btn.classList.toggle('selected', btn.dataset.avatar === user.avatar);
      btn.onclick = () => {
        $('profileAvatarPicker').querySelectorAll('.avatar-opt').forEach((b) => b.classList.remove('selected'));
        btn.classList.add('selected');
      };
    });

    const totalBooks = user.books.length;
    const finishedCount = user.books.filter((b) => b.finished || b.furthestPage >= b.totalPages).length;
    const totalPagesRead = Object.values(user.dailyLog).reduce((a, b) => a + b, 0);

    $('statBooks').textContent = totalBooks;
    $('statFinished').textContent = finishedCount;
    $('statPages').textContent = totalPagesRead;
    $('statStreak').textContent = calculateStreak(user.dailyLog) + 'd';

    // 30-day heatmap
    const hm = $('heatmapGrid');
    hm.innerHTML = '';
    for (let i = 29; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const key = d.toISOString().slice(0, 10);
      const count = user.dailyLog[key] || 0;
      const cell = document.createElement('div');
      cell.className = 'heat-cell';
      if (count >= user.dailyGoal) cell.classList.add('l3');
      else if (count >= Math.ceil(user.dailyGoal / 2)) cell.classList.add('l2');
      else if (count > 0) cell.classList.add('l1');
      cell.title = `${key}: ${count} pages read`;
      hm.appendChild(cell);
    }

    // All bookmarks list
    const bmList = $('allBookmarksList');
    bmList.innerHTML = '';
    const entries = [];
    user.books.forEach((b) => {
      b.bookmarks.forEach((bm) => entries.push({ book: b, bm }));
    });
    if (!entries.length) {
      bmList.innerHTML = '<div style="font-size:0.84rem;color:var(--text-muted);">No bookmarks saved yet. Open any book and click "Mark" to save pages and notes.</div>';
    } else {
      entries.forEach(({ book, bm }) => {
        const div = document.createElement('div');
        div.className = 'drawer-item';
        div.innerHTML = `<strong>${book.title} — Page ${bm.page}</strong><div style="color:var(--text-muted);margin-top:3px;">${bm.note || 'Bookmarked page'}</div>`;
        div.onclick = () => openBook(book.id, bm.page);
        bmList.appendChild(div);
      });
    }
  }

  $('profileForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const user = getUser();
    user.name = $('profName').value.trim();
    user.bio = $('profBio').value.trim();
    user.dailyGoal = Math.max(1, parseInt($('profGoal').value, 10) || 20);
    const sel = $('profileAvatarPicker').querySelector('.selected');
    if (sel) user.avatar = sel.dataset.avatar;
    persist();
    $('navAvatar').textContent = user.avatar;
    $('navUserName').textContent = user.name;
    $('heroName').textContent = user.name;
    showToast('Profile saved!');
  });

  $('exportNotesBtn').addEventListener('click', () => {
    const user = getUser();
    let md = `# Vellum Reading Notes — ${user.name}\n\n`;
    user.books.forEach((b) => {
      if (b.bookmarks.length) {
        md += `## ${b.title}\n`;
        b.bookmarks.forEach((bm) => {
          md += `- **Page ${bm.page}**: ${bm.note || '(No note)'}\n`;
        });
        md += '\n';
      }
    });
    downloadFile('vellum-bookmarks.md', md, 'text/markdown');
  });

  $('exportBackupBtn').addEventListener('click', () => {
    downloadFile('vellum-backup.json', JSON.stringify(state, null, 2), 'application/json');
  });

  $('importBackupBtn').addEventListener('click', () => $('importBackupInput').click());
  $('importBackupInput').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const imported = JSON.parse(await file.text());
      if (!imported.users) throw new Error('Invalid backup');
      state = imported;
      persist();
      enterApp();
      showToast('Backup restored! Re-upload PDF files if opening on a new device.');
    } catch {
      showToast('Invalid backup file');
    }
  });

  function downloadFile(filename, content, type) {
    const blob = new Blob([content], { type });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
  }

  /* ================= READER ENGINE ================= */
  async function openBook(bookId, startPage = null) {
    const user = getUser();
    const book = user.books.find((b) => b.id === bookId);
    if (!book) return;

    const buffer = await VellumDB.getPdfBinary(bookId);
    if (!buffer) {
      return showToast('PDF binary missing on this device. Please re-upload this PDF.');
    }

    activeBook = book;
    Object.keys(pageTextCache).forEach((k) => delete pageTextCache[k]);
    pdfDoc = await pdfjsLib.getDocument({ data: buffer.slice(0) }).promise;
    totalPages = pdfDoc.numPages;
    currentPage = startPage || book.currentPage || 1;
    book.lastReadAt = Date.now();
    persist();

    $('readerBookTitle').textContent = book.title;
    $('pageScrubber').max = totalPages;
    $('pageScrubber').value = currentPage;
    $('readerView').classList.remove('hidden');

    await loadTableOfContents();
    renderBookmarksDrawer();
    await renderReaderStage();
  }

  $('backToLibraryBtn').addEventListener('click', () => {
    stopAutoRead();
    stopTTS();
    $('readerView').classList.add('hidden');
    activeBook = null;
    pdfDoc = null;
    renderLibrary();
  });

  function isSinglePageSpread() {
    return window.innerWidth < 820;
  }

  async function renderPdfPageToCanvas(pageNum, canvas, targetHeight) {
    if (!pdfDoc || pageNum < 1 || pageNum > totalPages) {
      const ctx = canvas.getContext('2d');
      canvas.width = 400;
      canvas.height = 560;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      return;
    }
    const page = await pdfDoc.getPage(pageNum);
    const baseViewport = page.getViewport({ scale: 1 });
    const scale = (targetHeight / baseViewport.height) * zoomScale * (window.devicePixelRatio || 1);
    const viewport = page.getViewport({ scale });
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    canvas.style.width = Math.round(viewport.width / (window.devicePixelRatio || 1)) + 'px';
    canvas.style.height = Math.round(viewport.height / (window.devicePixelRatio || 1)) + 'px';
    await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
  }

  async function renderReaderStage() {
    if (!pdfDoc || !activeBook) return;

    activeBook.currentPage = currentPage;
    if (currentPage > (activeBook.furthestPage || 1)) {
      recordPagesRead(currentPage - activeBook.furthestPage);
      activeBook.furthestPage = currentPage;
    }
    if (currentPage >= totalPages) activeBook.finished = true;
    activeBook.lastReadAt = Date.now();
    persist();

    const pct = Math.round((currentPage / totalPages) * 100);
    $('pageIndicator').textContent = `Page ${currentPage} / ${totalPages}`;
    $('percentIndicator').textContent = `${pct}%`;
    $('pageScrubber').value = currentPage;
    $('prevPageArrow').disabled = currentPage <= 1;
    $('nextPageArrow').disabled = currentPage >= totalPages;

    const stageH = Math.max(320, $('readerStage').clientHeight - 36);

    $('flipbookWrapper').classList.toggle('hidden', readMode !== 'flip');
    $('slideWrapper').classList.toggle('hidden', readMode !== 'slide');
    $('scrollWrapper').classList.toggle('hidden', readMode !== 'scroll');

    if (readMode === 'flip') {
      const single = isSinglePageSpread();
      $('bookSpread').classList.toggle('single-page-mode', single);
      if (single) {
        $('leftPageSlot').classList.add('hidden');
        await renderPdfPageToCanvas(currentPage, $('rightCanvas'), stageH);
      } else {
        $('leftPageSlot').classList.remove('hidden');
        const leftNum = currentPage % 2 === 0 ? currentPage - 1 : currentPage;
        const rightNum = leftNum + 1;
        await renderPdfPageToCanvas(leftNum, $('leftCanvas'), stageH);
        await renderPdfPageToCanvas(rightNum <= totalPages ? rightNum : 0, $('rightCanvas'), stageH);
      }
    } else if (readMode === 'slide') {
      await renderPdfPageToCanvas(currentPage, $('slideCanvas'), stageH);
    } else if (readMode === 'scroll') {
      await buildVerticalScrollPages(stageH);
    }
  }

  async function buildVerticalScrollPages(stageH) {
    const container = $('scrollWrapper');
    if (container.dataset.bookId === activeBook.id && container.dataset.zoom === String(zoomScale)) {
      const target = container.querySelector(`[data-page="${currentPage}"]`);
      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    container.innerHTML = '';
    container.dataset.bookId = activeBook.id;
    container.dataset.zoom = String(zoomScale);

    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting && entry.intersectionRatio > 0.45) {
          const pg = parseInt(entry.target.dataset.page, 10);
          if (pg && pg !== currentPage) {
            currentPage = pg;
            activeBook.currentPage = pg;
            if (pg > activeBook.furthestPage) {
              recordPagesRead(pg - activeBook.furthestPage);
              activeBook.furthestPage = pg;
            }
            persist();
            $('pageIndicator').textContent = `Page ${pg} / ${totalPages}`;
            $('percentIndicator').textContent = `${Math.round((pg / totalPages) * 100)}%`;
            $('pageScrubber').value = pg;
          }
        }
      });
    }, { root: container, threshold: 0.5 });

    for (let p = 1; p <= totalPages; p++) {
      const wrap = document.createElement('div');
      wrap.className = 'scroll-page-item';
      wrap.dataset.page = p;
      const canvas = document.createElement('canvas');
      const tag = document.createElement('span');
      tag.className = 'scroll-page-tag';
      tag.textContent = `Page ${p}`;
      wrap.appendChild(canvas);
      wrap.appendChild(tag);
      container.appendChild(wrap);
      observer.observe(wrap);
      renderPdfPageToCanvas(p, canvas, stageH * 0.95);
    }

    const initial = container.querySelector(`[data-page="${currentPage}"]`);
    if (initial) initial.scrollIntoView({ block: 'start' });
  }

  /* ================= MANUAL DRAG / SWIPE & PAGE TURNING ================= */
  function stepSize() {
    return readMode === 'flip' && !isSinglePageSpread() ? 2 : 1;
  }

  async function goNextPage() {
    if (currentPage >= totalPages) return;
    const next = Math.min(totalPages, currentPage + stepSize());
    await animateTurn('next', () => {
      currentPage = next;
      playFlipSound();
      renderReaderStage();
    });
  }

  async function goPrevPage() {
    if (currentPage <= 1) return;
    const prev = Math.max(1, currentPage - stepSize());
    await animateTurn('prev', () => {
      currentPage = prev;
      playFlipSound();
      renderReaderStage();
    });
  }

  function animateTurn(direction, onComplete) {
    return new Promise((resolve) => {
      if (readMode === 'slide') {
        const card = $('slideCard');
        card.style.transition = 'transform 0.24s ease, opacity 0.24s ease';
        card.style.transform = `translateX(${direction === 'next' ? '-65px' : '65px'})`;
        card.style.opacity = '0.35';
        setTimeout(() => {
          onComplete();
          card.style.transition = 'none';
          card.style.transform = `translateX(${direction === 'next' ? '65px' : '-65px'})`;
          requestAnimationFrame(() => {
            card.style.transition = 'transform 0.26s ease, opacity 0.26s ease';
            card.style.transform = 'translateX(0)';
            card.style.opacity = '1';
            resolve();
          });
        }, 210);
      } else if (readMode === 'flip') {
        const leaf = $('turningLeaf');
        leaf.classList.remove('hidden');
        leaf.style.left = direction === 'next' ? '50%' : '0%';
        leaf.style.transformOrigin = direction === 'next' ? 'left center' : 'right center';
        leaf.style.transition = 'transform 0.36s cubic-bezier(0.25, 0.8, 0.25, 1)';
        leaf.style.transform = `rotateY(${direction === 'next' ? '-165deg' : '165deg'})`;
        setTimeout(() => {
          leaf.classList.add('hidden');
          leaf.style.transition = 'none';
          leaf.style.transform = 'rotateY(0deg)';
          onComplete();
          resolve();
        }, 320);
      } else {
        onComplete();
        resolve();
      }
    });
  }

  // Interactive Pointer Drag / Touch Swipe on Stage
  let dragStartX = null;
  let isDragging = false;
  const stageEl = $('readerStage');

  stageEl.addEventListener('pointerdown', (e) => {
    if (readMode === 'scroll' || e.target.closest('button')) return;
    dragStartX = e.clientX;
    isDragging = true;
  });

  stageEl.addEventListener('pointermove', (e) => {
    if (!isDragging || dragStartX === null) return;
    const dx = e.clientX - dragStartX;
    if (readMode === 'slide') {
      $('slideCard').style.transition = 'none';
      $('slideCard').style.transform = `translateX(${dx * 0.65}px) rotate(${dx * 0.015}deg)`;
    } else if (readMode === 'flip' && Math.abs(dx) > 12) {
      const leaf = $('turningLeaf');
      const goingNext = dx < 0;
      const angle = Math.max(-165, Math.min(165, (dx / 260) * 165));
      leaf.classList.remove('hidden');
      leaf.style.transition = 'none';
      leaf.style.left = goingNext ? '50%' : '0%';
      leaf.style.transformOrigin = goingNext ? 'left center' : 'right center';
      leaf.style.transform = `rotateY(${angle}deg)`;
    }
  });

  stageEl.addEventListener('pointerup', (e) => {
    if (!isDragging || dragStartX === null) return;
    const dx = e.clientX - dragStartX;
    isDragging = false;
    dragStartX = null;

    if (readMode === 'slide') {
      $('slideCard').style.transition = 'transform 0.25s ease';
      $('slideCard').style.transform = 'translateX(0)';
    } else if (readMode === 'flip') {
      $('turningLeaf').classList.add('hidden');
      $('turningLeaf').style.transform = 'rotateY(0deg)';
    }

    if (dx < -45) goNextPage();
    else if (dx > 45) goPrevPage();
    else if (Math.abs(dx) < 8) {
      // Tap left or right half of book to turn page
      const rect = stageEl.getBoundingClientRect();
      if (e.clientX - rect.left > rect.width * 0.55) goNextPage();
      else if (e.clientX - rect.left < rect.width * 0.45) goPrevPage();
    }
  });

  $('prevPageArrow').addEventListener('click', goPrevPage);
  $('nextPageArrow').addEventListener('click', goNextPage);

  document.addEventListener('keydown', (e) => {
    if ($('readerView').classList.contains('hidden') || e.target.tagName === 'INPUT') return;
    if (e.key === 'ArrowRight') goNextPage();
    if (e.key === 'ArrowLeft') goPrevPage();
    if (e.key === ' ') {
      e.preventDefault();
      toggleAutoRead();
    }
  });

  $('pageScrubber').addEventListener('input', (e) => {
    currentPage = parseInt(e.target.value, 10);
    renderReaderStage();
  });

  /* ================= MODE, ZOOM & SOUND CONTROLS ================= */
  document.querySelectorAll('[data-read-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-read-mode]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      readMode = btn.dataset.readMode;
      renderReaderStage();
    });
  });

  $('zoomInBtn').addEventListener('click', () => {
    zoomScale = Math.min(2.0, +(zoomScale + 0.15).toFixed(2));
    $('zoomLabel').textContent = Math.round(zoomScale * 100) + '%';
    renderReaderStage();
  });

  $('zoomOutBtn').addEventListener('click', () => {
    zoomScale = Math.max(0.6, +(zoomScale - 0.15).toFixed(2));
    $('zoomLabel').textContent = Math.round(zoomScale * 100) + '%';
    renderReaderStage();
  });

  $('soundToggleBtn').addEventListener('click', () => {
    state.soundEnabled = !state.soundEnabled;
    $('soundToggleBtn').textContent = state.soundEnabled ? '🔈 Sound: On' : '🔇 Sound: Off';
    persist();
  });

  /* ================= AUTO-READ & AUTO-SCROLL TIMER ================= */
  async function requestScreenWakeLock() {
    try {
      if ('wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen');
    } catch {}
  }

  function releaseScreenWakeLock() {
    if (wakeLock) {
      wakeLock.release().catch(() => {});
      wakeLock = null;
    }
  }

  function stopAutoRead() {
    clearInterval(autoTimer);
    autoTimer = null;
    $('autoReadControls').classList.add('hidden');
    $('autoReadBtn').classList.remove('btn-primary');
    releaseScreenWakeLock();
  }

  function toggleAutoRead() {
    if (autoTimer) {
      stopAutoRead();
      return;
    }
    $('autoReadControls').classList.remove('hidden');
    $('autoReadBtn').classList.add('btn-primary');
    requestScreenWakeLock();

    const intervalMap = { '1': 35, '2': 20, '3': 12, '5': 6 };
    autoSecondsLeft = intervalMap[$('autoRateSelect').value] || 20;

    autoTimer = setInterval(() => {
      const rate = parseInt($('autoRateSelect').value, 10) || 2;
      if (readMode === 'scroll') {
        $('scrollWrapper').scrollTop += rate * 1.6;
        $('autoCountdown').textContent = 'Scrolling...';
      } else {
        autoSecondsLeft--;
        $('autoCountdown').textContent = `Next page in ${autoSecondsLeft}s`;
        if (autoSecondsLeft <= 0) {
          if (currentPage >= totalPages) {
            stopAutoRead();
            showToast('Finished book!');
          } else {
            goNextPage();
            autoSecondsLeft = intervalMap[$('autoRateSelect').value] || 20;
          }
        }
      }
    }, readMode === 'scroll' ? 30 : 1000);
  }

  $('autoReadBtn').addEventListener('click', toggleAutoRead);
  $('autoRateSelect').addEventListener('change', () => {
    if (autoTimer) {
      stopAutoRead();
      toggleAutoRead();
    }
  });

  /* ================= AUDIOBOOK TEXT-TO-SPEECH (TTS) ================= */
  async function extractPageText(pageNum) {
    if (pageTextCache[pageNum]) return pageTextCache[pageNum];
    const page = await pdfDoc.getPage(pageNum);
    const content = await page.getTextContent();
    const text = content.items.map((i) => i.str).join(' ').replace(/\s+/g, ' ').trim();
    pageTextCache[pageNum] = text;
    return text;
  }

  function stopTTS() {
    isSpeaking = false;
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    $('ttsControls').classList.add('hidden');
    $('ttsBtn').classList.remove('btn-primary');
    releaseScreenWakeLock();
  }

  async function speakCurrentPage() {
    if (!('speechSynthesis' in window)) {
      return showToast('Text-to-Speech is not supported in this browser.');
    }
    window.speechSynthesis.cancel();
    isSpeaking = true;
    $('ttsControls').classList.remove('hidden');
    $('ttsBtn').classList.add('btn-primary');
    requestScreenWakeLock();

    const text = await extractPageText(currentPage);
    if (!text) {
      showToast('No readable text found on this page.');
      stopTTS();
      return;
    }

    const utter = new SpeechSynthesisUtterance(text);
    utter.rate = parseFloat($('ttsRateSelect').value) || 1.0;
    utter.onend = () => {
      if (isSpeaking && currentPage < totalPages) {
        goNextPage().then(() => speakCurrentPage());
      } else {
        stopTTS();
      }
    };
    window.speechSynthesis.speak(utter);
  }

  $('ttsBtn').addEventListener('click', () => (isSpeaking ? stopTTS() : speakCurrentPage()));
  $('ttsStopBtn').addEventListener('click', stopTTS);
  $('ttsRateSelect').addEventListener('change', () => {
    if (isSpeaking) speakCurrentPage();
  });

  /* ================= DRAWER: BOOKMARKS, TOC & SEARCH ================= */
  $('drawerToggleBtn').addEventListener('click', () => $('readerDrawer').classList.toggle('hidden'));
  $('closeDrawerBtn').addEventListener('click', () => $('readerDrawer').classList.add('hidden'));

  document.querySelectorAll('[data-drawer-tab]').forEach((tab) => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('[data-drawer-tab]').forEach((t) => t.classList.remove('active'));
      tab.classList.add('active');
      const target = tab.dataset.drawerTab;
      $('drawerBookmarks').classList.toggle('hidden', target !== 'bookmarks');
      $('drawerToc').classList.toggle('hidden', target !== 'toc');
      $('drawerSearch').classList.toggle('hidden', target !== 'search');
    });
  });

  function addBookmark(note = '') {
    if (!activeBook) return;
    const existing = activeBook.bookmarks.find((b) => b.page === currentPage);
    if (existing) {
      if (note) existing.note = note;
      showToast(`Updated bookmark on Page ${currentPage}`);
    } else {
      activeBook.bookmarks.push({ page: currentPage, note, createdAt: Date.now() });
      activeBook.bookmarks.sort((a, b) => a.page - b.page);
      showToast(`Bookmarked Page ${currentPage}`);
    }
    persist();
    renderBookmarksDrawer();
  }

  $('bookmarkPageBtn').addEventListener('click', () => addBookmark(''));
  $('saveBookmarkNoteBtn').addEventListener('click', () => {
    const note = $('bookmarkNoteInput').value.trim();
    addBookmark(note);
    $('bookmarkNoteInput').value = '';
  });

  function renderBookmarksDrawer() {
    const list = $('drawerBookmarkList');
    list.innerHTML = '';
    if (!activeBook || !activeBook.bookmarks.length) {
      list.innerHTML = '<div style="font-size:0.82rem;color:var(--text-muted);">No bookmarks in this book yet.</div>';
      return;
    }
    activeBook.bookmarks.forEach((bm) => {
      const item = document.createElement('div');
      item.className = 'drawer-item';
      item.innerHTML = `
        <div style="display:flex;justify-content:space-between;">
          <strong>Page ${bm.page}</strong>
          <span style="color:var(--danger);cursor:pointer;" data-rm="${bm.page}">✕</span>
        </div>
        <div style="color:var(--text-muted);margin-top:3px;">${bm.note || 'Saved page'}</div>
      `;
      item.onclick = (e) => {
        if (e.target.dataset.rm) {
          activeBook.bookmarks = activeBook.bookmarks.filter((b) => b.page !== bm.page);
          persist();
          renderBookmarksDrawer();
          return;
        }
        currentPage = bm.page;
        renderReaderStage();
      };
      list.appendChild(item);
    });
  }

  async function loadTableOfContents() {
    const tocEl = $('tocList');
    tocEl.innerHTML = '';
    const outline = await pdfDoc.getOutline();
    if (!outline || !outline.length) {
      tocEl.innerHTML = '<div style="font-size:0.82rem;color:var(--text-muted);">This PDF does not contain an embedded chapter outline.</div>';
      return;
    }
    for (const item of outline) {
      const div = document.createElement('div');
      div.className = 'drawer-item';
      div.textContent = item.title;
      div.onclick = async () => {
        try {
          const dest = typeof item.dest === 'string' ? await pdfDoc.getDestination(item.dest) : item.dest;
          const pageIndex = await pdfDoc.getPageIndex(dest[0]);
          currentPage = pageIndex + 1;
          renderReaderStage();
        } catch {}
      };
      tocEl.appendChild(div);
    }
  }

  $('runBookSearchBtn').addEventListener('click', async () => {
    const query = $('bookTextSearchInput').value.trim().toLowerCase();
    const resEl = $('searchResultsList');
    if (!query || !pdfDoc) return;
    resEl.innerHTML = '<div style="font-size:0.82rem;color:var(--text-muted);">Searching pages...</div>';

    const matches = [];
    for (let p = 1; p <= totalPages; p++) {
      const txt = await extractPageText(p);
      const idx = txt.toLowerCase().indexOf(query);
      if (idx !== -1) {
        const snippet = txt.slice(Math.max(0, idx - 35), Math.min(txt.length, idx + 65));
        matches.push({ page: p, snippet });
        if (matches.length >= 30) break;
      }
    }

    resEl.innerHTML = '';
    if (!matches.length) {
      resEl.innerHTML = '<div style="font-size:0.82rem;color:var(--text-muted);">No matching text found.</div>';
      return;
    }
    matches.forEach((m) => {
      const div = document.createElement('div');
      div.className = 'drawer-item';
      div.innerHTML = `<strong>Page ${m.page}</strong><div style="color:var(--text-muted);margin-top:3px;">...${m.snippet}...</div>`;
      div.onclick = () => {
        currentPage = m.page;
        renderReaderStage();
      };
      resEl.appendChild(div);
    });
  });

  window.addEventListener('resize', () => {
    if (activeBook && readMode === 'flip') renderReaderStage();
  });

  /* ================= INIT ================= */
  applyTheme(state.theme || 'cream');
  $('soundToggleBtn').textContent = state.soundEnabled ? '🔈 Sound: On' : '🔇 Sound: Off';
  VellumDB.openDB();
  if (state.currentUserId && state.users[state.currentUserId]) {
    enterApp();
  }
})();