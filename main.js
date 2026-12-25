const API_ROOT = 'http://127.0.0.1:8000';
const API_BASE = `${API_ROOT}/blogs`;
const TOKEN_KEY = 'papertrail_token';
const PREFS_KEY = 'papertrail_prefs';

const WRITING_PROMPTS = [
  { title: 'One quiet habit that changed my routine', category: 'Lifestyle' },
  { title: 'A piece of technology I wish existed five years ago', category: 'Technology' },
  { title: 'The most unexpected lesson from a project that went wrong', category: 'Ideas' },
  { title: 'A place I visited that felt completely different from photos', category: 'Travel' },
  { title: 'What I would tell my two-years-younger self over coffee', category: 'Personal' },
  { title: 'Why simple tools often beat complicated ones', category: 'Ideas' },
];

const $ = (id) => document.getElementById(id);
let blogs = [];
let currentView = 'all';
let currentCategory = 'All';
let activeReaderId = null;
let verifiedEmail = '';
let currentUser = null;
let promptIndex = Math.floor(Math.random() * WRITING_PROMPTS.length);
let toastTimer;


function getPrefs() {
  try {
    return {
      defaultCategory: 'Personal',
      defaultStatus: 'draft',
      readerSize: '16px',
      ...JSON.parse(localStorage.getItem(PREFS_KEY) || '{}'),
    };
  } catch {
    return { defaultCategory: 'Personal', defaultStatus: 'draft', readerSize: '16px' };
  }
}

function applyPrefs() {
  const prefs = getPrefs();
  if ($('readerContent')) {
    $('readerContent').style.fontSize = prefs.readerSize;
  }
}

function updateSidebarAccount(user) {
  currentUser = user;
  if (user) {
    const initial = (user.username || '?')[0].toUpperCase();
    if ($('sidebarAvatar')) $('sidebarAvatar').textContent = initial;
    if ($('sidebarUsername')) $('sidebarUsername').textContent = `@${user.username}`;
    if ($('sidebarEmail')) $('sidebarEmail').textContent = user.email || '';
    if ($('sidebarLoggedInActions')) $('sidebarLoggedInActions').style.display = 'flex';
    if ($('sidebarLoggedOutActions')) $('sidebarLoggedOutActions').style.display = 'none';
  } else {
    if ($('sidebarAvatar')) $('sidebarAvatar').textContent = '?';
    if ($('sidebarUsername')) $('sidebarUsername').textContent = 'Guest';
    if ($('sidebarEmail')) $('sidebarEmail').textContent = 'Not signed in';
    if ($('sidebarLoggedInActions')) $('sidebarLoggedInActions').style.display = 'none';
    if ($('sidebarLoggedOutActions')) $('sidebarLoggedOutActions').style.display = 'flex';
  }
}

function openSettingsModal() {
  if (!currentUser) {
    openAuthModal();
    return;
  }
  const prefs = getPrefs();
  $('settingsAvatar').textContent = (currentUser.username || '?')[0].toUpperCase();
  $('settingsUsername').textContent = `@${currentUser.username}`;
  $('settingsEmail').textContent = currentUser.email || '';
  const joined = currentUser.created_at ? ` · Joined ${formatDate(currentUser.created_at)}` : '';
  $('settingsJoined').textContent = `✓ Verified Gmail${joined}`;
  $('prefDefaultCategory').value = prefs.defaultCategory;
  $('prefDefaultStatus').value = prefs.defaultStatus;
  $('prefReaderSize').value = prefs.readerSize;
  $('settingsModal').classList.remove('hidden');
  document.body.style.overflow = 'hidden';
}

function closeSettingsModal() {
  $('settingsModal')?.classList.add('hidden');
  document.body.style.overflow = '';
}

function saveSettings(event) {
  event.preventDefault();
  const prefs = {
    defaultCategory: $('prefDefaultCategory').value,
    defaultStatus: $('prefDefaultStatus').value,
    readerSize: $('prefReaderSize').value,
  };
  localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  applyPrefs();
  closeSettingsModal();
  showToast('Workspace settings saved.');
}

function getToken() { return localStorage.getItem(TOKEN_KEY); }
function setToken(token) { localStorage.setItem(TOKEN_KEY, token); }
function clearToken() { localStorage.removeItem(TOKEN_KEY); }
function authHeaders(extra = {}) {
  const token = getToken();
  return token ? { ...extra, Authorization: `Bearer ${token}` } : extra;
}

function estimateReadTime(text = '') {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  const mins = Math.max(1, Math.ceil(words / 200));
  return `${mins} min read`;
}

function renderSparkPrompt() {
  const prompt = WRITING_PROMPTS[promptIndex];
  if ($('sparkPrompt')) {
    $('sparkPrompt').textContent = `“${prompt.title}”`;
  }
}

function normalizeBlog(blog) {
  return {
    ...blog,
    id: String(blog.id),
    createdAt: blog.created_at.endsWith('Z') ? blog.created_at : `${blog.created_at}Z`,
    updatedAt: blog.updated_at.endsWith('Z') ? blog.updated_at : `${blog.updated_at}Z`,
  };
}

function showAuthStep(step) {
  const forms = ['loginForm', 'signupStep1Form', 'signupStep2Form', 'signupStep3Form'];
  forms.forEach(id => $(id)?.classList.add('hidden'));
  ['loginError', 'signupStep1Error', 'signupStep2Error', 'signupStep3Error'].forEach(id => {
    if ($(id)) {
      $(id).classList.add('hidden');
      $(id).textContent = '';
    }
  });

  if (step === 'login') {
    $('authTitle').textContent = 'Sign in to your workspace';
    $('loginForm').classList.remove('hidden');
    setTimeout(() => $('loginUsername')?.focus(), 50);
  } else if (step === 'step1') {
    $('authTitle').textContent = 'Verify your Gmail';
    $('signupStep1Form').classList.remove('hidden');
    setTimeout(() => $('signupEmail')?.focus(), 50);
  } else if (step === 'step2') {
    $('authTitle').textContent = 'Enter verification OTP';
    $('otpNotice').textContent = `We sent a 6-digit OTP to ${verifiedEmail}.`;
    $('signupStep2Form').classList.remove('hidden');
    $('otpInput').value = '';
    setTimeout(() => $('otpInput')?.focus(), 50);
  } else if (step === 'step3') {
    $('authTitle').textContent = 'Finish creating account';
    $('verifiedEmailBadge').textContent = `✓ Gmail verified: ${verifiedEmail}`;
    $('signupStep3Form').classList.remove('hidden');
    setTimeout(() => $('signupUsername')?.focus(), 50);
  }
}

function openAuthModal() {
  $('loginForm')?.reset();
  $('signupStep1Form')?.reset();
  $('signupStep2Form')?.reset();
  $('signupStep3Form')?.reset();
  verifiedEmail = '';
  showAuthStep('login');
  $('authModal').classList.remove('hidden');
  $('signInBtn')?.classList.remove('hidden');
  $('userBar').classList.add('hidden');
  $('userBar').style.display = 'none';
  document.body.style.overflow = 'hidden';
}

function closeAuthModal() {
  $('authModal').classList.add('hidden');
  document.body.style.overflow = '';
}

function showUserBar(username) {
  $('userBadge').textContent = `@${username}`;
  $('signInBtn')?.classList.add('hidden');
  $('userBar').classList.remove('hidden');
  $('userBar').style.display = 'flex';
}

function handleUnauthorized() {
  clearToken();
  blogs = [];
  closeEditor();
  closeReader();
  render();
  updateSidebarAccount(null);
  openAuthModal();
}

async function checkSession() {
  if (!getToken()) {
    openAuthModal();
    return;
  }

  try {
    const response = await fetch(`${API_ROOT}/auth/me`, { headers: authHeaders() });
    if (response.status === 401) {
      handleUnauthorized();
      return;
    }
    if (!response.ok) throw new Error('Session check failed');
    const user = await response.json();
    closeAuthModal();
    showUserBar(user.username);
    updateSidebarAccount(user);
    await loadBlogs();
  } catch (error) {
    console.error(error);
    openAuthModal();
    showToast('Could not connect to backend. Start Uvicorn first.');
  }
}

async function loginRequest(username, password) {
  const formBody = new URLSearchParams({ username, password });
  const response = await fetch(`${API_ROOT}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: formBody,
  });

  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(err.detail || 'Invalid username or password');
  }

  const data = await response.json();
  setToken(data.access_token);
}

async function handleLoginSubmit(event) {
  event.preventDefault();
  const username = $('loginUsername').value.trim();
  const password = $('loginPassword').value;
  $('loginError').classList.add('hidden');

  try {
    await loginRequest(username, password);
    await checkSession();
    showToast(`Welcome back, ${username}!`);
  } catch (error) {
    $('loginError').textContent = error.message;
    $('loginError').classList.remove('hidden');
  }
}

async function sendOtpRequest(email) {
  const res = await fetch(`${API_ROOT}/auth/send-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || 'Could not send OTP');
  }
}

async function handleStep1Submit(event) {
  event.preventDefault();
  const email = $('signupEmail').value.trim().toLowerCase();
  $('signupStep1Error').classList.add('hidden');
  const btn = $('sendOtpBtn');
  btn.disabled = true;
  btn.textContent = 'Sending OTP...';

  try {
    await sendOtpRequest(email);
    verifiedEmail = email;
    showToast('OTP sent to your Gmail!');
    showAuthStep('step2');
  } catch (error) {
    $('signupStep1Error').textContent = error.message;
    $('signupStep1Error').classList.remove('hidden');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Verify Gmail';
  }
}

async function handleStep2Submit(event) {
  event.preventDefault();
  const otp = $('otpInput').value.trim();
  $('signupStep2Error').classList.add('hidden');
  const btn = $('verifyOtpBtn');
  btn.disabled = true;
  btn.textContent = 'Verifying...';

  try {
    const res = await fetch(`${API_ROOT}/auth/verify-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: verifiedEmail, otp }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.detail || 'Invalid OTP');
    }
    showToast('Gmail verified! Now set your username & password.');
    showAuthStep('step3');
  } catch (error) {
    $('signupStep2Error').textContent = error.message;
    $('signupStep2Error').classList.remove('hidden');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Verify OTP';
  }
}

async function handleResendOtp() {
  if (!verifiedEmail) return;
  $('signupStep2Error').classList.add('hidden');
  try {
    await sendOtpRequest(verifiedEmail);
    showToast('New OTP sent to your Gmail!');
  } catch (error) {
    $('signupStep2Error').textContent = error.message;
    $('signupStep2Error').classList.remove('hidden');
  }
}

async function handleStep3Submit(event) {
  event.preventDefault();
  const username = $('signupUsername').value.trim();
  const password = $('signupPassword').value;
  $('signupStep3Error').classList.add('hidden');
  const btn = $('createAccountBtn');
  btn.disabled = true;
  btn.textContent = 'Creating...';

  try {
    const res = await fetch(`${API_ROOT}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, email: verifiedEmail, password }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.detail || 'Could not create account');
    }
    await loginRequest(username, password);
    await checkSession();
    showToast(`Account created! Welcome, ${username}!`);
  } catch (error) {
    $('signupStep3Error').textContent = error.message;
    $('signupStep3Error').classList.remove('hidden');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Create Account';
  }
}

function logout() {
  clearToken();
  blogs = [];
  closeEditor();
  closeReader();
  render();
  closeSettingsModal();
  updateSidebarAccount(null);
  openAuthModal();
  showToast('Logged out.');
}

async function loadBlogs() {
  try {
    const response = await fetch(`${API_BASE}/`, { headers: authHeaders() });
    if (response.status === 401) {
      handleUnauthorized();
      return;
    }
    if (!response.ok) throw new Error('Failed to load stories');
    const data = await response.json();
    blogs = data.map(normalizeBlog);
    render();
  } catch (error) {
    console.error(error);
    showToast('Could not connect to backend. Is Uvicorn running?');
  }
}

function escapeHTML(value = '') {
  return String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
}

function formatDate(date) {
  return new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(date));
}

function showToast(message) {
  const toast = $('toast');
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 2300);
}

function updateStats() {
  const published = blogs.filter(b => b.status === 'published').length;
  $('allCount').textContent = blogs.length;
  $('totalStat').textContent = blogs.length;
  $('publishedStat').textContent = published;
  $('draftStat').textContent = blogs.length - published;
}

function visibleBlogs() {
  const query = $('searchInput').value.trim().toLowerCase();
  let result = blogs.filter(blog => {
    const viewMatch = currentView === 'all' || blog.status === (currentView === 'published' ? 'published' : 'draft');
    const categoryMatch = currentCategory === 'All' || blog.category === currentCategory;
    const searchMatch = !query || [blog.title, blog.excerpt, blog.content, blog.category].join(' ').toLowerCase().includes(query);
    return viewMatch && categoryMatch && searchMatch;
  });
  const sort = $('sortSelect').value;
  result.sort((a, b) =>
    sort === 'az'
      ? a.title.localeCompare(b.title)
      : sort === 'oldest'
        ? new Date(a.updatedAt) - new Date(b.updatedAt)
        : new Date(b.updatedAt) - new Date(a.updatedAt)
  );
  return result;
}

function render() {
  updateStats();
  const list = visibleBlogs();
  $('storiesGrid').innerHTML = list.map(blog => `
    <article class="story-card">
      <div class="card-top">
        <span class="category-tag" data-cat="${escapeHTML(blog.category)}">${escapeHTML(blog.category)}</span>
        <span class="status-tag ${blog.status}">${blog.status === 'published' ? '● Published' : '○ Draft'}</span>
      </div>
      <h3>${escapeHTML(blog.title)}</h3>
      <p class="excerpt">${escapeHTML(blog.excerpt || blog.content.slice(0, 150))}</p>
      <div class="card-bottom">
        <span class="card-date">${formatDate(blog.updatedAt)} · ${estimateReadTime(blog.content)}</span>
        <div class="card-actions">
          <button class="text-action" data-action="read" data-id="${blog.id}">Read</button>
          <button class="text-action" data-action="edit" data-id="${blog.id}">Edit</button>
          <button class="text-action" data-action="delete" data-id="${blog.id}">Delete</button>
        </div>
      </div>
    </article>`).join('');
  const empty = list.length === 0;
  $('emptyState').classList.toggle('hidden', !empty);
  $('storiesGrid').classList.toggle('hidden', empty);
  $('resultLabel').textContent = `${list.length} ${list.length === 1 ? 'story' : 'stories'} · Browse and manage your writing.`;
  if (empty && (blogs.length || $('searchInput').value || currentCategory !== 'All')) {
    $('emptyTitle').textContent = 'No stories found.';
    $('emptyText').textContent = 'Try another search or category, or create a new story.';
    $('emptyCreateBtn').textContent = '＋ Create a story';
  } else {
    $('emptyTitle').textContent = 'A blank page is full of possibility.';
    $('emptyText').textContent = 'Create your first story and let the ideas flow.';
    $('emptyCreateBtn').textContent = '＋ Write your first story';
  }
}

function setView(view) {
  currentView = view;
  const titles = { all: 'All stories', published: 'Published', drafts: 'Drafts' };
  $('pageTitle').innerHTML = `${titles[view]}<span class="heading-period">.</span>`;
  $('breadcrumbTitle').textContent = titles[view];
  document.querySelectorAll('.nav-item').forEach(btn => btn.classList.toggle('active', btn.dataset.view === view));
  render();
}

function openEditor(blog = null, prefill = null) {
  $('blogForm').reset();
  $('blogId').value = blog?.id || '';
  $('blogTitle').value = blog?.title || prefill?.title || '';
  const prefs = getPrefs();
  $('blogCategory').value = blog?.category || prefill?.category || prefs.defaultCategory;
  $('blogStatus').value = blog?.status || prefs.defaultStatus;
  $('blogExcerpt').value = blog?.excerpt || '';
  $('blogContent').value = blog?.content || '';
  $('editorTitle').textContent = blog ? 'Edit your story' : 'Create a story';
  $('saveBtn').textContent = blog ? 'Update story' : 'Save story';
  updateWordCount();
  $('editorModal').classList.remove('hidden');
  document.body.style.overflow = 'hidden';
  setTimeout(() => (prefill ? $('blogContent') : $('blogTitle')).focus(), 50);
}

function closeEditor() {
  $('editorModal').classList.add('hidden');
  document.body.style.overflow = '';
}

async function saveBlog(event) {
  event.preventDefault();
  const id = $('blogId').value;
  const payload = {
    title: $('blogTitle').value.trim(),
    category: $('blogCategory').value,
    status: $('blogStatus').value,
    excerpt: $('blogExcerpt').value.trim(),
    content: $('blogContent').value.trim(),
  };
  if (!payload.title || !payload.content) return;

  try {
    const url = id ? `${API_BASE}/${id}` : `${API_BASE}/`;
    const method = id ? 'PUT' : 'POST';

    const response = await fetch(url, {
      method,
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });

    if (response.status === 401) {
      handleUnauthorized();
      return;
    }
    if (!response.ok) throw new Error('Failed to save story');
    const saved = normalizeBlog(await response.json());

    if (id) {
      const index = blogs.findIndex(b => b.id === String(id));
      if (index !== -1) blogs[index] = saved;
      showToast('Your story has been updated.');
    } else {
      blogs.unshift(saved);
      showToast('Your new story has been saved.');
    }

    closeEditor();
    setView(currentView);
  } catch (error) {
    console.error(error);
    showToast('Error saving story. Check your backend server.');
  }
}

function openReader(id) {
  const blog = blogs.find(b => b.id === String(id));
  if (!blog) return;
  activeReaderId = String(id);
  $('readerCategory').textContent = blog.category.toUpperCase();
  $('readerTitle').textContent = blog.title;
  $('readerMeta').textContent = `${blog.status === 'published' ? 'Published' : 'Draft'} · Updated ${formatDate(blog.updatedAt)} · ${estimateReadTime(blog.content)}`;
  $('readerExcerpt').textContent = blog.excerpt;
  $('readerExcerpt').classList.toggle('hidden', !blog.excerpt);
  $('readerContent').textContent = blog.content;
  $('readerModal').classList.remove('hidden');
  document.body.style.overflow = 'hidden';
}

function closeReader() {
  $('readerModal').classList.add('hidden');
  document.body.style.overflow = '';
}

function editBlog(id) {
  const blog = blogs.find(b => b.id === String(id));
  if (blog) {
    closeReader();
    openEditor(blog);
  }
}

async function deleteBlog(id) {
  const blog = blogs.find(b => b.id === String(id));
  if (!blog) return;
  if (!confirm(`Delete “${blog.title}”? This cannot be undone.`)) return;

  try {
    const response = await fetch(`${API_BASE}/${id}`, {
      method: 'DELETE',
      headers: authHeaders(),
    });
    if (response.status === 401) {
      handleUnauthorized();
      return;
    }
    if (!response.ok) throw new Error('Failed to delete story');

    blogs = blogs.filter(b => b.id !== String(id));
    closeReader();
    render();
    showToast('Story deleted.');
  } catch (error) {
    console.error(error);
    showToast('Error deleting story. Check your backend server.');
  }
}

function updateWordCount() {
  const text = $('blogContent').value.trim();
  const words = text.split(/\s+/).filter(Boolean).length;
  $('wordCount').textContent = `${words} ${words === 1 ? 'word' : 'words'} · ${estimateReadTime(text)}`;
}

document.addEventListener('DOMContentLoaded', () => {
  $('todayLabel').textContent = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short' }).format(new Date());
  renderSparkPrompt();

  $('shufflePromptBtn')?.addEventListener('click', () => {
    promptIndex = (promptIndex + 1) % WRITING_PROMPTS.length;
    renderSparkPrompt();
  });
  $('usePromptBtn')?.addEventListener('click', () => {
    openEditor(null, WRITING_PROMPTS[promptIndex]);
  });

  document.querySelectorAll('.nav-item').forEach(btn => btn.addEventListener('click', () => setView(btn.dataset.view)));
  document.querySelectorAll('.chip').forEach(btn => btn.addEventListener('click', () => {
    currentCategory = btn.dataset.category;
    document.querySelectorAll('.chip').forEach(chip => chip.classList.toggle('selected', chip === btn));
    render();
  }));

  // Auth & 3-step Signup events
  $('signInBtn')?.addEventListener('click', openAuthModal);
  $('loginForm').addEventListener('submit', handleLoginSubmit);
  $('goToSignupBtn').addEventListener('click', () => showAuthStep('step1'));
  document.querySelectorAll('.go-to-login').forEach(btn => btn.addEventListener('click', () => showAuthStep('login')));
  $('signupStep1Form').addEventListener('submit', handleStep1Submit);
  $('signupStep2Form').addEventListener('submit', handleStep2Submit);
  $('resendOtpBtn').addEventListener('click', handleResendOtp);
  $('changeEmailBtn').addEventListener('click', () => showAuthStep('step1'));
  $('signupStep3Form').addEventListener('submit', handleStep3Submit);
  $('logoutBtn').addEventListener('click', logout);

  // Blog events
  $('newBlogBtn').addEventListener('click', () => openEditor());
  $('emptyCreateBtn').addEventListener('click', () => openEditor());
  $('closeModalBtn').addEventListener('click', closeEditor);
  $('cancelBtn').addEventListener('click', closeEditor);
  $('blogForm').addEventListener('submit', saveBlog);
  $('blogContent').addEventListener('input', updateWordCount);
  $('searchInput').addEventListener('input', render);
  $('sortSelect').addEventListener('change', render);
  $('closeReaderBtn').addEventListener('click', closeReader);
  $('readerEditBtn').addEventListener('click', () => editBlog(activeReaderId));
  $('readerDeleteBtn').addEventListener('click', () => deleteBlog(activeReaderId));
  $('storiesGrid').addEventListener('click', event => {
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    const { action, id } = button.dataset;
    if (action === 'read') openReader(id);
    if (action === 'edit') editBlog(id);
    if (action === 'delete') deleteBlog(id);
  });
  [$('editorModal'), $('readerModal')].forEach(modal => modal.addEventListener('click', event => {
    if (event.target === modal) {
      modal === $('editorModal') ? closeEditor() : closeReader();
    }
  }));
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      closeEditor();
      closeReader();
    }
  });


  // Sidebar account & Settings modal events
  applyPrefs();
  $('openSettingsBtn')?.addEventListener('click', openSettingsModal);
  $('sidebarLogoutBtn')?.addEventListener('click', logout);
  $('sidebarSignInBtn')?.addEventListener('click', openAuthModal);
  $('closeSettingsBtn')?.addEventListener('click', closeSettingsModal);
  $('cancelSettingsBtn')?.addEventListener('click', closeSettingsModal);
  $('settingsLogoutBtn')?.addEventListener('click', logout);
  $('settingsForm')?.addEventListener('submit', saveSettings);
  $('settingsModal')?.addEventListener('click', event => {
    if (event.target === $('settingsModal')) closeSettingsModal();
  });

  checkSession();
});
