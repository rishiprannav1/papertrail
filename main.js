const API_ROOT = 'http://127.0.0.1:8000';
const API_BASE = `${API_ROOT}/blogs`;
const TOKEN_KEY = 'papertrail_token';
const PREFS_KEY = 'papertrail_prefs';
const DEFAULT_TOPICS = ['Personal', 'Technology', 'Lifestyle', 'Ideas', 'Travel', 'Other'];
const CUSTOM_CATS_KEY = 'papertrail_custom_categories';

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
let currentComments = [];
let activeReplyParentId = null;
let activeEditCommentId = null;
let moderationQueue = { blogs: [], comments: [], counts: { total_flagged: 0, spam_blogs: 0, pending_blogs: 0, spam_comments: 0, pending_comments: 0, reported_comments: 0 } };
let communityBlogs = [];
let bookmarkedBlogs = [];
let likedBlogs = [];
let communityFeedScope = 'all';
let myProfileData = null;
let writersList = [];
let activeReaderBlog = null;
let activeProfileModalUsername = null;
let editorImages = [];
let notificationsList = [];
let unreadNotifCount = 0;
let lastSeenNotifId = 0;
let notifInitialLoaded = false;
let articleAlerts = [];
let notifPrefs = null;
let newslettersList = [];
let subscribersList = [];
let dmConversations = [];
let activeDmUser = null;
let dmUnreadCount = 0;
let lastDmMessageIds = '';
let isSendingDm = false;
let lastLikedBlogId = null;
let streamOrderedIds = [];
let streamStartBlogId = null;
const translationCache = new Map();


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

function updateSettingsProfileSummary(p) {
  const username = p.username || '';
  const displayName = (p.display_name || '').trim();
  const hasDistinctName = displayName && displayName.toLowerCase() !== username.toLowerCase();
  const avatarChar = (displayName || username || '?')[0].toUpperCase();

  $('settingsAvatar').textContent = avatarChar;
  if ($('settingsDisplayName')) {
    $('settingsDisplayName').textContent = hasDistinctName ? displayName : `@${username}`;
  }
  if ($('settingsUsername')) {
    $('settingsUsername').textContent = `@${username}`;
    $('settingsUsername').classList.toggle('hidden', !hasDistinctName);
  }
  $('settingsEmail').textContent = p.email || currentUser?.email || '';
  const joined = p.created_at ? ` · Joined ${formatDate(p.created_at)}` : '';
  $('settingsJoined').textContent = `✓ Verified Gmail${joined}`;

  const bio = (p.bio || '').trim();
  if ($('settingsBio')) {
    $('settingsBio').textContent = bio;
    $('settingsBio').classList.toggle('hidden', !bio);
  }

  if ($('settingsProfileMeta')) {
    const meta = [];
    if (p.location) meta.push(`<span>📍 ${escapeHTML(p.location)}</span>`);
    if (p.website) {
      const safeUrl = /^https?:\/\//i.test(p.website) ? p.website : `https://${p.website}`;
      meta.push(`<a href="${escapeHTML(safeUrl)}" target="_blank" rel="noopener noreferrer">🔗 ${escapeHTML(p.website)}</a>`);
    }
    $('settingsProfileMeta').innerHTML = meta.join('');
    $('settingsProfileMeta').classList.toggle('hidden', meta.length === 0);
  }

  if (typeof p.followers_count === 'number' && $('settingsFollowersCount')) {
    $('settingsFollowersCount').textContent = p.followers_count;
  }
  if (typeof p.following_count === 'number' && $('settingsFollowingCount')) {
    $('settingsFollowingCount').textContent = p.following_count;
  }
  if (typeof p.published_count === 'number' && $('settingsPublishedCount')) {
    $('settingsPublishedCount').textContent = p.published_count;
  }
}

async function openSettingsModal() {
  closeMobileDrawer();
  if (!currentUser) {
    openAuthModal();
    return;
  }
  const prefs = getPrefs();
  updateSettingsProfileSummary(currentUser);

  syncDynamicTopics();
  $('prefDefaultCategory').value = prefs.defaultCategory;
  $('prefDefaultStatus').value = prefs.defaultStatus;
  $('prefReaderSize').value = prefs.readerSize;
  $('settingsModal').classList.remove('hidden');
  document.body.style.overflow = 'hidden';

  try {
    const res = await fetch(`${API_ROOT}/community/profile/me`, { headers: authHeaders() });
    if (res.ok) {
      const data = await res.json();
      myProfileData = { profile: data.profile, blogs: (data.blogs || []).map(normalizeBlog) };
      updateSettingsProfileSummary({ ...data.profile, email: currentUser.email });
    }
  } catch (err) {
    console.error(err);
  }
}

function closeSettingsModal() {
  $('settingsModal')?.classList.add('hidden');
  document.body.style.overflow = '';
}

function saveSettings(event) {
  event.preventDefault();
  const prefs = {
    defaultCategory: $('prefDefaultCategory').value.trim() || 'Personal',
    defaultStatus: $('prefDefaultStatus').value,
    readerSize: $('prefReaderSize').value,
  };
  localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  applyPrefs();
  closeSettingsModal();
  showToast('Workspace settings saved.');
}

// Per-tab JWT isolation: sessionStorage lets two browser tabs stay logged in
// as DIFFERENT users simultaneously without overwriting each other's session!
function getToken() {
  const tabToken = sessionStorage.getItem(TOKEN_KEY);
  if (tabToken) return tabToken;
  const saved = localStorage.getItem(TOKEN_KEY);
  if (saved) {
    sessionStorage.setItem(TOKEN_KEY, saved);
    return saved;
  }
  return null;
}

function setToken(token) {
  sessionStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(TOKEN_KEY, token);
}

function clearToken() {
  sessionStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(TOKEN_KEY);
}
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
  const authorUsername = blog.author_username || (currentUser?.username || '');
  return {
    ...blog,
    id: String(blog.id),
    slug: blog.slug || (authorUsername ? `${authorUsername}/${blog.id}` : String(blog.id)),
    scheduled_at: blog.scheduled_at ? (blog.scheduled_at.endsWith('Z') ? blog.scheduled_at : `${blog.scheduled_at}Z`) : null,
    cover_image: blog.cover_image || '',
    images: Array.isArray(blog.images) ? blog.images : [],
    is_spam: Boolean(blog.is_spam),
    spam_score: Number(blog.spam_score || 0),
    spam_reason: blog.spam_reason || '',
    moderation_status: blog.moderation_status || 'approved',
    comment_count: Number(blog.comment_count || 0),
    likes_count: Number(blog.likes_count || 0),
    is_liked: Boolean(blog.is_liked),
    is_bookmarked: Boolean(blog.is_bookmarked),
    author_username: blog.author_username || (currentUser?.username || ''),
    author_display_name: blog.author_display_name || blog.author_username || '',
    is_following_author: Boolean(blog.is_following_author),
    is_subscribed_to_author: Boolean(blog.is_subscribed_to_author),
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
  closeMobileDrawer();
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
    await checkHashSlugRoute();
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
    await Promise.all([loadModerationQueue(), loadBookmarks(), loadLikedBlogs(), loadNotifications(), loadWritersQuietly(), loadDmUnreadCount()]);
    render();
  } catch (error) {
    console.error(error);
    showToast('Could not connect to backend. Is Uvicorn running?');
  }
}

function findBlogById(id) {
  const sid = String(id);
  return (
    blogs.find(b => b.id === sid) ||
    communityBlogs.find(b => b.id === sid) ||
    bookmarkedBlogs.find(b => b.id === sid) ||
    likedBlogs.find(b => b.id === sid) ||
    (myProfileData?.blogs || []).find(b => b.id === sid) ||
    (activeReaderBlog && activeReaderBlog.id === sid ? activeReaderBlog : null)
  );
}

function syncBlogAcrossLists(blogId, patch) {
  const sid = String(blogId);
  [blogs, communityBlogs, bookmarkedBlogs, likedBlogs, myProfileData?.blogs || []].forEach(arr => {
    const found = arr.find(b => b.id === sid);
    if (found) Object.assign(found, patch);
  });
  if (activeReaderBlog && activeReaderBlog.id === sid) {
    Object.assign(activeReaderBlog, patch);
  }
}

async function loadCommunityFeed() {
  try {
    const followingOnly = communityFeedScope === 'following';
    const res = await fetch(`${API_ROOT}/community/feed?following_only=${followingOnly}`, {
      headers: authHeaders(),
    });
    if (res.status === 401) {
      handleUnauthorized();
      return;
    }
    if (!res.ok) throw new Error('Could not load community feed');
    const data = await res.json();
    communityBlogs = data.map(normalizeBlog);
    render();
  } catch (err) {
    console.error(err);
    showToast('Could not load community feed.');
  }
}

async function loadBookmarks() {
  if (!getToken()) return;
  try {
    const res = await fetch(`${API_ROOT}/community/bookmarks`, { headers: authHeaders() });
    if (res.status === 401) return;
    if (!res.ok) return;
    const data = await res.json();
    bookmarkedBlogs = data.map(normalizeBlog);
    updateStats();
  } catch (err) {
    console.error(err);
  }
}

async function loadLikedBlogs() {
  if (!getToken()) return;
  try {
    const res = await fetch(`${API_ROOT}/community/likes`, { headers: authHeaders() });
    if (res.status === 401) return;
    if (!res.ok) return;
    const data = await res.json();
    likedBlogs = data.map(normalizeBlog);
    updateStats();
  } catch (err) {
    console.error(err);
  }
}

async function toggleLikeBlog(blogId) {
  try {
    const res = await fetch(`${API_ROOT}/community/blogs/${blogId}/like`, {
      method: 'POST',
      headers: authHeaders(),
    });
    if (res.status === 401) {
      handleUnauthorized();
      return;
    }
    if (!res.ok) throw new Error('Could not update like');
    const data = await res.json();
    syncBlogAcrossLists(blogId, { is_liked: data.liked, likes_count: data.likes_count });
    if (data.liked) {
      lastLikedBlogId = String(blogId);
    } else if (lastLikedBlogId === String(blogId)) {
      lastLikedBlogId = null;
    }
    await loadLikedBlogs();
    updateReaderEngagement();
    render();
  } catch (err) {
    console.error(err);
    showToast('Could not update like.');
  }
}

async function toggleBookmarkBlog(blogId) {
  try {
    const res = await fetch(`${API_ROOT}/community/blogs/${blogId}/bookmark`, {
      method: 'POST',
      headers: authHeaders(),
    });
    if (res.status === 401) {
      handleUnauthorized();
      return;
    }
    if (!res.ok) throw new Error('Could not update bookmark');
    const data = await res.json();
    syncBlogAcrossLists(blogId, { is_bookmarked: data.bookmarked });
    await loadBookmarks();
    updateReaderEngagement();
    render();
    showToast(data.bookmarked ? 'Saved to bookmarks.' : 'Removed from bookmarks.');
  } catch (err) {
    console.error(err);
    showToast('Could not update bookmark.');
  }
}

async function loadMyProfileAndWriters() {
  try {
    const [profRes, writersRes] = await Promise.all([
      fetch(`${API_ROOT}/community/profile/me`, { headers: authHeaders() }),
      fetch(`${API_ROOT}/community/writers`, { headers: authHeaders() }),
    ]);
    if (profRes.status === 401) {
      handleUnauthorized();
      return;
    }
    if (profRes.ok) {
      const pData = await profRes.json();
      myProfileData = {
        profile: pData.profile,
        blogs: (pData.blogs || []).map(normalizeBlog),
      };
    }
    if (writersRes.ok) {
      writersList = await writersRes.json();
    }
    renderProfileSection();
  } catch (err) {
    console.error(err);
    showToast('Could not load profile.');
  }
}

function renderProfileSection() {
  if (!myProfileData) return;
  const p = myProfileData.profile;
  const name = p.display_name || p.username;
  $('myProfileAvatar').textContent = (name || '?')[0].toUpperCase();
  $('myProfileDisplayName').textContent = name;
  $('myProfileHandle').textContent = `@${p.username}`;
  $('myProfileBio').textContent = p.bio || 'Add a short bio so readers know what you write about.';
  $('myFollowersCount').textContent = p.followers_count || 0;
  $('myFollowingCount').textContent = p.following_count || 0;
  $('myPublishedCount').textContent = p.published_count || 0;

  const metaParts = [];
  if (p.location) metaParts.push(`<span>📍 ${escapeHTML(p.location)}</span>`);
  if (p.website) {
    const safeUrl = /^https?:\/\//i.test(p.website) ? p.website : `https://${p.website}`;
    metaParts.push(`<a href="${escapeHTML(safeUrl)}" target="_blank" rel="noopener noreferrer">🔗 ${escapeHTML(p.website)}</a>`);
  }
  if (p.created_at) metaParts.push(`<span>Joined ${formatDate(p.created_at)}</span>`);
  $('myProfileMeta').innerHTML = metaParts.join('');

  $('writersCountLabel').textContent = `${writersList.length} ${writersList.length === 1 ? 'writer' : 'writers'}`;
  $('writersGrid').innerHTML = writersList.map(w => `
    <div class="writer-card">
      <div class="writer-card-top">
        <div class="writer-card-id" data-open-profile="${escapeHTML(w.username)}">
          <span class="comment-avatar">${escapeHTML((w.display_name || w.username || '?')[0].toUpperCase())}</span>
          <div>
            <strong>${escapeHTML(w.display_name || w.username)}</strong>
            <span>@${escapeHTML(w.username)}</span>
          </div>
        </div>
        ${w.is_self ? `<span class="verified-pill">You</span>` : `
          <div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end;">
            <button type="button" class="mod-action-btn ${w.is_following ? 'approve' : ''}" data-follow-user="${w.id}">${w.is_following ? 'Following' : 'Follow'}</button>
            <button type="button" class="mod-action-btn ${w.is_subscribed ? 'approve' : ''}" data-subscribe-user="${w.id}">${w.is_subscribed ? 'Subscribed' : 'Subscribe'}</button>
          </div>`}
      </div>
      <p class="writer-card-bio">${escapeHTML(w.bio || 'Writer on Papertrail.')}</p>
      <span class="writer-card-stats">${w.followers_count} followers · ${w.subscribers_count || 0} subscribers · ${w.published_count} published</span>
    </div>
  `).join('');

  const myBlogs = myProfileData.blogs || [];
  $('myProfileStoriesCount').textContent = `${myBlogs.length} ${myBlogs.length === 1 ? 'story' : 'stories'}`;
  $('myProfileStoriesGrid').innerHTML = myBlogs.length
    ? myBlogs.map(renderStoryCard).join('')
    : `<div class="mod-empty">No published stories yet. Publish a draft to share it with the community!</div>`;
}

async function saveMyProfile(event) {
  event.preventDefault();
  try {
    const res = await fetch(`${API_ROOT}/community/profile/me`, {
      method: 'PUT',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        display_name: $('profDisplayName').value.trim(),
        location: $('profLocation').value.trim(),
        website: $('profWebsite').value.trim(),
        bio: $('profBio').value.trim(),
      }),
    });
    if (res.status === 401) {
      handleUnauthorized();
      return;
    }
    if (!res.ok) throw new Error('Could not save profile');
    $('profileEditForm').classList.add('hidden');
    showToast('Profile updated.');
    await loadMyProfileAndWriters();
  } catch (err) {
    console.error(err);
    showToast('Could not save profile.');
  }
}

async function toggleFollowUser(userId) {
  try {
    const res = await fetch(`${API_ROOT}/community/profiles/${userId}/follow`, {
      method: 'POST',
      headers: authHeaders(),
    });
    if (res.status === 401) {
      handleUnauthorized();
      return;
    }
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.detail || 'Could not update follow');
    }
    const data = await res.json();
    showToast(data.following ? 'Following writer!' : 'Unfollowed writer.');
    if (activeReaderBlog && activeReaderBlog.owner_id === Number(userId)) {
      activeReaderBlog.is_following_author = data.following;
      updateReaderEngagement();
    }
    if (currentView === 'profile') await loadMyProfileAndWriters();
    if (currentView === 'community') await loadCommunityFeed();
    return data;
  } catch (err) {
    console.error(err);
    showToast(err.message || 'Could not update follow.');
  }
}

async function toggleSubscribeNewsletter(authorId) {
  try {
    const res = await fetch(`${API_ROOT}/newsletters/subscribe/${authorId}`, {
      method: 'POST',
      headers: authHeaders(),
    });
    if (res.status === 401) {
      handleUnauthorized();
      return;
    }
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.detail || 'Could not update subscription');
    }
    const data = await res.json();
    showToast(data.subscribed ? 'Subscribed to newsletter!' : 'Unsubscribed from newsletter.');
    if (activeReaderBlog && Number(activeReaderBlog.owner_id) === Number(authorId)) {
      activeReaderBlog.is_subscribed_to_author = data.subscribed;
      updateReaderEngagement();
    }
    [blogs, communityBlogs, bookmarkedBlogs, likedBlogs].forEach(arr => {
      arr.forEach(b => {
        if (Number(b.owner_id) === Number(authorId)) {
          b.is_subscribed_to_author = data.subscribed;
        }
      });
    });
    if (currentView === 'profile') await loadMyProfileAndWriters();
    if (currentView === 'community' || currentView === 'feed') renderSocialFeed();
    return data;
  } catch (err) {
    console.error(err);
    showToast(err.message || 'Could not update subscription.');
  }
}

async function openAuthorProfileModal(username) {
  if (!username) return;
  activeProfileModalUsername = username;
  try {
    const res = await fetch(`${API_ROOT}/community/profiles/${encodeURIComponent(username)}`, {
      headers: authHeaders(),
    });
    if (res.status === 401) {
      handleUnauthorized();
      return;
    }
    if (!res.ok) throw new Error('Profile not found');
    const data = await res.json();
    const p = data.profile;
    const pBlogs = (data.blogs || []).map(normalizeBlog);
    // Keep them findable when clicked
    pBlogs.forEach(pb => {
      if (!communityBlogs.find(b => b.id === pb.id) && !blogs.find(b => b.id === pb.id)) {
        communityBlogs.push(pb);
      }
    });

    $('profileModalTitle').textContent = p.display_name || `@${p.username}`;
    $('profileModalBody').innerHTML = `
      <div class="profile-hero-top" style="margin-bottom:16px;">
        <div class="profile-avatar-xl">${escapeHTML((p.display_name || p.username || '?')[0].toUpperCase())}</div>
        <div class="profile-hero-info">
          <h2 style="font-size:22px;">${escapeHTML(p.display_name || p.username)}</h2>
          <p class="profile-handle">@${escapeHTML(p.username)}</p>
          <p class="profile-bio">${escapeHTML(p.bio || 'Writer on Papertrail.')}</p>
          <div class="profile-meta-row">
            ${p.location ? `<span>📍 ${escapeHTML(p.location)}</span>` : ''}
            <span>Joined ${formatDate(p.created_at)}</span>
          </div>
        </div>
        ${p.is_self ? '' : `
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="mod-action-btn ${p.is_following ? 'approve' : ''}" id="modalFollowBtn" data-follow-user="${p.id}">${p.is_following ? 'Following' : 'Follow'}</button>
            <button type="button" class="mod-action-btn ${p.is_subscribed ? 'approve' : ''}" data-subscribe-user="${p.id}">${p.is_subscribed ? 'Subscribed' : 'Subscribe'}</button>
            ${p.is_mutual ? `<button type="button" class="primary-btn" style="padding:5px 12px;font-size:12px;" data-message-user="${p.id}">Message</button>` : `<span class="comment-date" style="align-self:center;">Follow each other to message</span>`}
          </div>`}
      </div>
      <div class="profile-stats-bar" style="margin-bottom:16px;">
        <button type="button" class="profile-stat-btn" data-open-connections="followers" data-user-id="${p.id}" data-username="${escapeHTML(p.username)}">
          <strong>${p.followers_count}</strong><span>Followers</span>
        </button>
        <button type="button" class="profile-stat-btn" data-open-connections="following" data-user-id="${p.id}" data-username="${escapeHTML(p.username)}">
          <strong>${p.following_count}</strong><span>Following</span>
        </button>
        <div class="profile-stat-btn static"><strong>${p.subscribers_count || 0}</strong><span>Subscribers</span></div>
        <div class="profile-stat-btn static"><strong>${p.published_count}</strong><span>Published</span></div>
      </div>
      <div class="stories-grid" style="grid-template-columns:1fr;">
        ${pBlogs.length ? pBlogs.map(renderStoryCard).join('') : `<div class="mod-empty">No published stories yet.</div>`}
      </div>
    `;
    $('profileModal').classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  } catch (err) {
    console.error(err);
    showToast('Could not open profile.');
  }
}

function closeProfileModal() {
  $('profileModal')?.classList.add('hidden');
  if ($('readerModal')?.classList.contains('hidden')) {
    document.body.style.overflow = '';
  }
}

async function openConnectionsModal(type, userId, username) {
  try {
    const res = await fetch(`${API_ROOT}/community/profiles/${userId}/${type}`, {
      headers: authHeaders(),
    });
    if (!res.ok) throw new Error('Could not load list');
    const list = await res.json();
    $('connectionsModalTitle').textContent = type === 'followers' ? `@${username} · Followers` : `@${username} · Following`;
    $('connectionsList').innerHTML = list.length
      ? list.map(u => `
        <div class="connection-row">
          <div class="connection-row-info" data-open-profile="${escapeHTML(u.username)}">
            <span class="comment-avatar">${escapeHTML((u.display_name || u.username || '?')[0].toUpperCase())}</span>
            <div>
              <strong style="display:block;font-size:14px;">${escapeHTML(u.display_name || u.username)}</strong>
              <span style="font-size:12px;color:var(--accent);">@${escapeHTML(u.username)}</span>
            </div>
          </div>
          ${u.is_self ? `<span class="verified-pill">You</span>` : `<button type="button" class="mod-action-btn ${u.is_following ? 'approve' : ''}" data-follow-user="${u.id}">${u.is_following ? 'Following' : 'Follow'}</button>`}
        </div>
      `).join('')
      : `<div class="mod-empty">No ${type} yet.</div>`;
    $('connectionsModal').classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  } catch (err) {
    console.error(err);
    showToast(`Could not load ${type}.`);
  }
}

async function openLikesModal(blogId) {
  if (!blogId) return;
  try {
    const res = await fetch(`${API_ROOT}/community/blogs/${blogId}/likes`, {
      headers: authHeaders(),
    });
    if (!res.ok) throw new Error('Could not load likes');
    const likers = await res.json();
    const blog = findBlogById(blogId);
    $('likesModalTitle').textContent = blog ? `Likes · ${likers.length}` : 'Liked by';
    $('likesModalList').innerHTML = likers.length
      ? likers.map(u => `
        <div class="connection-row">
          <div class="connection-row-info" data-open-profile="${escapeHTML(u.username)}">
            <span class="comment-avatar">${escapeHTML((u.display_name || u.username || '?')[0].toUpperCase())}</span>
            <div>
              <strong style="display:block;font-size:14px;">${escapeHTML(u.display_name || u.username)}</strong>
              <span style="font-size:12px;color:var(--accent);">@${escapeHTML(u.username)}</span>
            </div>
          </div>
          ${u.is_self ? `<span class="verified-pill">You</span>` : `<button type="button" class="mod-action-btn ${u.is_following ? 'approve' : ''}" data-liker-follow="${u.id}">${u.is_following ? 'Following' : 'Follow'}</button>`}
        </div>
      `).join('')
      : `<div class="mod-empty">No likes yet.</div>`;
    $('likesModal')?.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  } catch (err) {
    console.error(err);
    showToast('Could not load list of likes.');
  }
}

function openReportBlogModal(blogId) {
  if (!blogId) return;
  $('reportBlogForm')?.reset();
  if ($('reportBlogId')) $('reportBlogId').value = String(blogId);
  $('reportBlogModal')?.classList.remove('hidden');
  document.body.style.overflow = 'hidden';
}

function closeReportBlogModal() {
  $('reportBlogModal')?.classList.add('hidden');
  if ($('readerModal')?.classList.contains('hidden') && currentView !== 'stream') {
    document.body.style.overflow = '';
  }
}

async function handleReportBlogSubmit(event) {
  event.preventDefault();
  const blogId = $('reportBlogId')?.value;
  if (!blogId) return;
  const reason = $('reportBlogReason')?.value || 'Spam / unwanted content';
  const details = $('reportBlogDetails')?.value.trim() || '';
  try {
    const res = await fetch(`${API_BASE}/${blogId}/report`, {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ reason, details }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.detail || 'Could not submit report');
    }
    const data = await res.json();
    closeReportBlogModal();
    if (data.hidden_from_feed) {
      showToast(`AI flagged this blog as spam/abusive (${data.provider}) and hid it from the Feed!`);
      communityBlogs = communityBlogs.filter(b => b.id !== String(blogId));
      closeReader();
      if (currentView === 'stream') setView('feed');
      render();
    } else if (data.ai_triggered) {
      showToast(`Report recorded (${data.report_count}). AI review verdict: ${data.verdict}.`);
    } else {
      showToast(`Report submitted (${data.report_count}). Multiple reports trigger automatic AI review.`);
    }
    await loadModerationQueue();
  } catch (err) {
    showToast(err.message || 'Could not submit report.');
  }
}

function closeLikesModal() {
  $('likesModal')?.classList.add('hidden');
  if ($('readerModal')?.classList.contains('hidden') && $('profileModal')?.classList.contains('hidden') && currentView !== 'stream') {
    document.body.style.overflow = '';
  }
}

function closeConnectionsModal() {
  $('connectionsModal')?.classList.add('hidden');
  if ($('readerModal')?.classList.contains('hidden') && $('profileModal')?.classList.contains('hidden')) {
    document.body.style.overflow = '';
  }
}

async function moderateBlog(id, moderationStatus) {
  try {
    const res = await fetch(`${API_BASE}/${id}/moderate`, {
      method: 'PATCH',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ moderation_status: moderationStatus }),
    });
    if (res.status === 401) {
      handleUnauthorized();
      return;
    }
    if (!res.ok) throw new Error('Moderation update failed');
    const updated = normalizeBlog(await res.json());
    const idx = blogs.findIndex(b => b.id === String(id));
    if (idx !== -1) blogs[idx] = updated;
    await loadModerationQueue();
    render();
    showToast(`Story marked as ${moderationStatus}.`);
  } catch (err) {
    console.error(err);
    showToast('Could not update story moderation status.');
  }
}

// =========================================================
// Moderation Queue & Spam Scan
// =========================================================
async function loadModerationQueue() {
  if (!getToken()) return;
  try {
    const res = await fetch(`${API_ROOT}/moderation/queue`, { headers: authHeaders() });
    if (res.status === 401) return;
    if (!res.ok) return;
    moderationQueue = await res.json();
    updateStats();
    if (currentView === 'moderation') {
      renderModerationQueue();
    }
  } catch (err) {
    console.error(err);
  }
}

function renderModerationQueue() {
  const counts = moderationQueue.counts || {};
  $('modPendingComments').textContent = counts.pending_comments || 0;
  $('modSpamComments').textContent = counts.spam_comments || 0;
  $('modPendingBlogs').textContent = counts.pending_blogs || 0;
  $('modSpamBlogs').textContent = counts.spam_blogs || 0;

  const comments = moderationQueue.comments || [];
  const modBlogs = moderationQueue.blogs || [];
  $('modCommentsCountLabel').textContent = `${comments.length} ${comments.length === 1 ? 'item' : 'items'}`;
  $('modBlogsCountLabel').textContent = `${modBlogs.length} ${modBlogs.length === 1 ? 'item' : 'items'}`;
  $('moderationSummary').textContent = counts.total_flagged
    ? `${counts.total_flagged} flagged ${counts.total_flagged === 1 ? 'item needs' : 'items need'} your attention.`
    : 'All stories and comments look clean.';

  $('modCommentsList').innerHTML = comments.length
    ? comments.map(c => `
      <div class="mod-card">
        <div class="mod-card-head">
          <div class="story-meta-badges">
            <span class="mod-card-title">@${escapeHTML(c.author_username)}</span>
            <span class="comment-date">on “${escapeHTML(c.blog_title || `Story #${c.blog_id}`)}”</span>
            ${renderModerationBadge(c.status, c.spam_score, c.is_reported)}
          </div>
          <span class="comment-date">${formatDate(c.created_at.endsWith('Z') ? c.created_at : `${c.created_at}Z`)}</span>
        </div>
        <p class="mod-card-body">${escapeHTML(c.content)}</p>
        ${c.spam_reason ? `<p class="mod-card-reason">Flag reason: ${escapeHTML(c.spam_reason)}</p>` : ''}
        <div class="mod-card-actions">
          <button type="button" class="mod-action-btn approve" data-mod-comment="approved" data-id="${c.id}">Approve</button>
          <button type="button" class="mod-action-btn spam" data-mod-comment="spam" data-id="${c.id}">Mark spam</button>
          <button type="button" class="mod-action-btn" data-mod-comment="hidden" data-id="${c.id}">Hide</button>
          <button type="button" class="mod-action-btn" data-open-blog="${c.blog_id}">Open story</button>
          <button type="button" class="mod-action-btn spam" data-del-comment="${c.id}">Delete</button>
        </div>
      </div>`).join('')
    : `<div class="mod-empty">No flagged comments or replies right now.</div>`;

  $('modBlogsList').innerHTML = modBlogs.length
    ? modBlogs.map(b => `
      <div class="mod-card">
        <div class="mod-card-head">
          <div class="story-meta-badges">
            <span class="mod-card-title">${escapeHTML(b.title)}</span>
            <span class="category-tag" data-cat="${escapeHTML(b.category)}">${escapeHTML(b.category)}</span>
            ${renderModerationBadge(b.moderation_status, b.spam_score, false)}
          </div>
          <span class="comment-date">${formatDate(b.updated_at.endsWith('Z') ? b.updated_at : `${b.updated_at}Z`)}</span>
        </div>
        <p class="mod-card-body">${escapeHTML((b.excerpt || b.content || '').slice(0, 200))}</p>
        ${b.spam_reason ? `<p class="mod-card-reason">Flag reason: ${escapeHTML(b.spam_reason)}</p>` : ''}
        <div class="mod-card-actions">
          <button type="button" class="mod-action-btn approve" data-mod-blog="approved" data-id="${b.id}">Approve</button>
          <button type="button" class="mod-action-btn spam" data-mod-blog="spam" data-id="${b.id}">Mark spam</button>
          <button type="button" class="mod-action-btn" data-mod-blog="hidden" data-id="${b.id}">Hide</button>
          <button type="button" class="mod-action-btn" data-open-blog="${b.id}">Read</button>
          <button type="button" class="mod-action-btn spam" data-del-blog="${b.id}">Delete</button>
        </div>
      </div>`).join('')
    : `<div class="mod-empty">No flagged or spam stories right now.</div>`;
}

async function handleRescanSpam() {
  const btn = $('rescanSpamBtn');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Scanning...';
  }
  try {
    const res = await fetch(`${API_ROOT}/moderation/scan`, {
      method: 'POST',
      headers: authHeaders(),
    });
    if (res.status === 401) {
      handleUnauthorized();
      return;
    }
    if (!res.ok) throw new Error('Scan failed');
    const summary = await res.json();
    await loadBlogs();
    await checkHashSlugRoute();
    showToast(`Scan done: ${summary.blogs_flagged} stories, ${summary.comments_flagged} comments flagged.`);
  } catch (err) {
    console.error(err);
    showToast('Could not complete spam scan.');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = '↻ Re-scan all for spam';
    }
  }
}

// =========================================================
// Comments & Threaded Replies (Reader Modal)
// =========================================================
function countThreadComments(list = []) {
  return list.reduce((sum, c) => sum + 1 + countThreadComments(c.replies || []), 0);
}

async function loadComments(blogId) {
  if (!blogId || !getToken()) return;
  const includeFlagged = $('showFlaggedComments') ? $('showFlaggedComments').checked : true;
  try {
    const res = await fetch(`${API_BASE}/${blogId}/comments?include_flagged=${includeFlagged}`, {
      headers: authHeaders(),
    });
    if (res.status === 401) {
      handleUnauthorized();
      return;
    }
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.detail || `HTTP ${res.status}`);
    }
    currentComments = await res.json();
    renderComments();
  } catch (err) {
    console.error('Comments load error:', err);
    $('commentsList').innerHTML = `<div class="comments-empty">Could not load comments (${escapeHTML(err.message || 'network error')}).</div>`;
  }
}

function formatCommentWithMentions(text = '') {
  const escaped = escapeHTML(text);
  return escaped.replace(/@([a-zA-Z0-9_.-]+)/g, (match, username) =>
    `<button type="button" class="mention-tag" data-open-mention="${escapeHTML(username)}">@${escapeHTML(username)}</button>`
  );
}

function renderCommentNode(comment) {
  const dateStr = comment.created_at.endsWith('Z') ? comment.created_at : `${comment.created_at}Z`;
  const initial = (comment.author_username || '?')[0].toUpperCase();
  const isOwner = currentUser && currentUser.id === comment.author_id;
  const statusClass = comment.status === 'spam'
    ? 'is-spam'
    : comment.status === 'pending'
      ? 'is-pending'
      : comment.status === 'hidden'
        ? 'is-hidden'
        : '';

  const repliesHtml = (comment.replies || []).length
    ? `<div class="comment-replies">${comment.replies.map(renderCommentNode).join('')}</div>`
    : '';

  const replyFormHtml = activeReplyParentId === comment.id
    ? `<form class="reply-composer" data-reply-form="${comment.id}">
        <textarea rows="2" maxlength="2000" placeholder="Write a reply to @${escapeHTML(comment.author_username)}..." required></textarea>
        <div class="inline-composer-actions">
          <button type="button" class="secondary-btn" data-cancel-reply>Cancel</button>
          <button type="submit" class="primary-btn">Post reply</button>
        </div>
      </form>`
    : '';

  const editFormHtml = activeEditCommentId === comment.id
    ? `<form class="edit-comment-box" data-edit-comment-form="${comment.id}">
        <textarea rows="2" maxlength="2000" required>${escapeHTML(comment.content)}</textarea>
        <div class="inline-composer-actions">
          <button type="button" class="secondary-btn" data-cancel-edit-comment>Cancel</button>
          <button type="submit" class="primary-btn">Save</button>
        </div>
      </form>`
    : `<p class="comment-body">${formatCommentWithMentions(comment.content)}</p>`;

  const reasonHtml = comment.spam_reason && comment.status !== 'approved'
    ? `<span class="comment-reason ${comment.status === 'spam' ? 'spam' : ''}">${escapeHTML(comment.spam_reason)}</span>`
    : '';

  const modButtons = [];
  if (comment.status !== 'approved') {
    modButtons.push(`<button type="button" class="text-action" data-comment-mod="approved" data-comment-id="${comment.id}">Approve</button>`);
  }
  if (comment.status !== 'spam') {
    modButtons.push(`<button type="button" class="text-action" data-comment-mod="spam" data-comment-id="${comment.id}">Mark spam</button>`);
  }
  if (comment.status !== 'hidden') {
    modButtons.push(`<button type="button" class="text-action" data-comment-mod="hidden" data-comment-id="${comment.id}">Hide</button>`);
  }

  return `
    <div class="comment-item ${statusClass}">
      <div class="comment-head">
        <div class="comment-author-wrap">
          <span class="comment-avatar">${escapeHTML(initial)}</span>
          <span class="comment-author">@${escapeHTML(comment.author_username)}</span>
          <span class="comment-date">${formatDate(dateStr)}</span>
          ${renderModerationBadge(comment.status, comment.spam_score, comment.is_reported)}
        </div>
      </div>
      ${editFormHtml}
      ${reasonHtml}
      <div class="comment-actions">
        <button type="button" class="text-action" data-reply-to="${comment.id}">Reply</button>
        ${isOwner ? `<button type="button" class="text-action" data-edit-comment="${comment.id}">Edit</button>` : ''}
        ${!comment.is_reported && comment.status === 'approved' ? `<button type="button" class="text-action" data-report-comment="${comment.id}">Report</button>` : ''}
        ${modButtons.join('')}
        <button type="button" class="text-action" data-delete-comment="${comment.id}">Delete</button>
      </div>
      ${replyFormHtml}
      ${repliesHtml}
    </div>
  `;
}

function renderComments() {
  const total = countThreadComments(currentComments);
  if ($('commentsCount')) $('commentsCount').textContent = total;
  if (!$('commentsList')) return;
  if (!currentComments.length) {
    $('commentsList').innerHTML = `<div class="comments-empty">No comments yet. Start the conversation above.</div>`;
    return;
  }
  $('commentsList').innerHTML = currentComments.map(renderCommentNode).join('');
}

async function postComment(blogId, content, parentId = null) {
  const trimmed = (content || '').trim();
  if (!trimmed || !blogId) return;
  try {
    const res = await fetch(`${API_BASE}/${blogId}/comments`, {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ content: trimmed, parent_id: parentId }),
    });
    if (res.status === 401) {
      handleUnauthorized();
      return;
    }
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.detail || 'Could not post comment');
    }
    const created = await res.json();
    activeReplyParentId = null;
    if (created.status === 'spam') {
      showToast(`Auto-flagged as spam (score ${created.spam_score}): ${created.spam_reason}`);
    } else if (created.status === 'pending') {
      showToast(`Held for moderation review: ${created.spam_reason}`);
    } else {
      showToast(parentId ? 'Reply posted.' : 'Comment posted.');
    }
    await Promise.all([loadComments(blogId), loadModerationQueue()]);
    const blog = blogs.find(b => b.id === String(blogId));
    if (blog && created.status !== 'hidden') {
      blog.comment_count = (blog.comment_count || 0) + 1;
      render();
    }
  } catch (err) {
    console.error(err);
    showToast(err.message || 'Could not post comment.');
  }
}

async function saveEditedComment(commentId, content) {
  const trimmed = (content || '').trim();
  if (!trimmed) return;
  try {
    const res = await fetch(`${API_ROOT}/comments/${commentId}`, {
      method: 'PUT',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ content: trimmed }),
    });
    if (res.status === 401) {
      handleUnauthorized();
      return;
    }
    if (!res.ok) throw new Error('Could not update comment');
    activeEditCommentId = null;
    showToast('Comment updated.');
    await Promise.all([loadComments(activeReaderId), loadModerationQueue()]);
  } catch (err) {
    console.error(err);
    showToast('Could not update comment.');
  }
}

async function moderateComment(commentId, status) {
  try {
    const res = await fetch(`${API_ROOT}/comments/${commentId}/moderate`, {
      method: 'PATCH',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ status }),
    });
    if (res.status === 401) {
      handleUnauthorized();
      return;
    }
    if (!res.ok) throw new Error('Moderation failed');
    showToast(`Comment marked as ${status}.`);
    await loadModerationQueue();
    if (activeReaderId) await loadComments(activeReaderId);
  } catch (err) {
    console.error(err);
    showToast('Could not moderate comment.');
  }
}

async function reportComment(commentId) {
  try {
    const res = await fetch(`${API_ROOT}/comments/${commentId}/report`, {
      method: 'PATCH',
      headers: authHeaders(),
    });
    if (res.status === 401) {
      handleUnauthorized();
      return;
    }
    if (!res.ok) throw new Error('Report failed');
    showToast('Comment reported for moderation review.');
    await loadModerationQueue();
    if (activeReaderId) await loadComments(activeReaderId);
  } catch (err) {
    console.error(err);
    showToast('Could not report comment.');
  }
}

async function deleteComment(commentId) {
  if (!confirm('Delete this comment and its replies?')) return;
  try {
    const res = await fetch(`${API_ROOT}/comments/${commentId}`, {
      method: 'DELETE',
      headers: authHeaders(),
    });
    if (res.status === 401) {
      handleUnauthorized();
      return;
    }
    if (!res.ok) throw new Error('Delete failed');
    showToast('Comment deleted.');
    await loadModerationQueue();
    if (activeReaderId) await loadComments(activeReaderId);
  } catch (err) {
    console.error(err);
    showToast('Could not delete comment.');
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
  const nonSpamBlogs = blogs.filter(b => !b.is_spam && b.moderation_status !== 'spam');
  const published = nonSpamBlogs.filter(b => b.status === 'published').length;
  const scheduled = nonSpamBlogs.filter(b => b.status === 'scheduled').length;
  const spamBlogsCount = blogs.filter(b => b.is_spam || b.moderation_status === 'spam').length;
  $('allCount').textContent = nonSpamBlogs.length;
  $('totalStat').textContent = blogs.length;
  $('publishedStat').textContent = published;
  $('draftStat').textContent = nonSpamBlogs.filter(b => b.status === 'draft').length;
  if ($('scheduledCount')) $('scheduledCount').textContent = scheduled;
  if ($('bookmarkCount')) $('bookmarkCount').textContent = bookmarkedBlogs.length;
  if ($('likedCount')) $('likedCount').textContent = likedBlogs.length;
  if ($('notifCount')) $('notifCount').textContent = unreadNotifCount;
  if ($('membersCount')) $('membersCount').textContent = writersList.length;
  if ($('dmUnreadCount')) $('dmUnreadCount').textContent = dmUnreadCount;
  if ($('spamCount')) $('spamCount').textContent = spamBlogsCount;
  if ($('moderationCount')) {
    $('moderationCount').textContent = moderationQueue.counts?.total_flagged ?? spamBlogsCount;
  }
}

function visibleBlogs() {
  const query = $('searchInput').value.trim().toLowerCase();
  const spamFilter = $('spamFilterSelect')?.value || 'hide';

  let source = blogs;
  if (currentView === 'community') source = communityBlogs;
  else if (currentView === 'bookmarks') source = bookmarkedBlogs;
  else if (currentView === 'likes') source = likedBlogs;

  let result = source.filter(blog => {
    const isBlogSpam = blog.is_spam || blog.moderation_status === 'spam';
    let viewMatch = true;
    if (currentView === 'published') viewMatch = blog.status === 'published';
    else if (currentView === 'drafts') viewMatch = blog.status === 'draft';
    else if (currentView === 'scheduled') viewMatch = blog.status === 'scheduled';
    else if (currentView === 'spam') viewMatch = isBlogSpam;

    let spamMatch = true;
    if (currentView !== 'spam' && currentView !== 'community' && currentView !== 'bookmarks' && currentView !== 'likes') {
      if (spamFilter === 'hide') spamMatch = !isBlogSpam;
      else if (spamFilter === 'only') spamMatch = isBlogSpam;
    }

    const categoryMatch = currentCategory === 'All' || blog.category === currentCategory;
    const searchMatch = !query || [blog.title, blog.excerpt, blog.content, blog.category, blog.author_username].join(' ').toLowerCase().includes(query);
    return viewMatch && spamMatch && categoryMatch && searchMatch;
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


function getCustomCategories() {
  try {
    const saved = JSON.parse(localStorage.getItem(CUSTOM_CATS_KEY) || '[]');
    return Array.isArray(saved) ? saved : [];
  } catch {
    return [];
  }
}

function saveCustomCategories(list) {
  localStorage.setItem(CUSTOM_CATS_KEY, JSON.stringify(list));
}

function getAllTopics() {
  const seen = new Set();
  const topics = [];
  const addTopic = (raw) => {
    const clean = String(raw || '').trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      topics.push(clean);
    }
  };

  DEFAULT_TOPICS.forEach(addTopic);
  getCustomCategories().forEach(addTopic);
  blogs.forEach(b => addTopic(b.category));
  return topics;
}

function populateSelectOptions(selectEl, topics) {
  if (!selectEl) return;
  const previous = selectEl.value;
  selectEl.innerHTML = topics
    .map(t => `<option value="${escapeHTML(t)}">${escapeHTML(t)}</option>`)
    .join('');
  if (previous && topics.includes(previous)) {
    selectEl.value = previous;
  }
}

function syncDynamicTopics() {
  const topics = getAllTopics();

  populateSelectOptions($('blogCategory'), topics);
  populateSelectOptions($('prefDefaultCategory'), topics);

  const row = $('categoryRow');
  if (row) {
    if (currentCategory !== 'All' && !topics.includes(currentCategory)) {
      currentCategory = 'All';
    }
    row.innerHTML = [
      `<button class="chip ${currentCategory === 'All' ? 'selected' : ''}" data-category="All">All topics</button>`,
      ...topics.map(t => `<button class="chip ${currentCategory === t ? 'selected' : ''}" data-category="${escapeHTML(t)}">${escapeHTML(t)}</button>`)
    ].join('');
  }
}

function renderSavedCategories() {
  const container = $('savedCategoriesList');
  if (!container) return;
  const customSet = new Set(getCustomCategories().map(c => c.toLowerCase()));
  const topics = getAllTopics();

  container.innerHTML = topics.map(t => {
    const isCustom = customSet.has(t.toLowerCase());
    return `<span class="saved-cat-pill ${isCustom ? 'custom' : ''}">
      ${escapeHTML(t)}
      ${isCustom ? `<button type="button" class="cat-remove-btn" data-remove-cat="${escapeHTML(t)}" aria-label="Remove ${escapeHTML(t)}">×</button>` : ''}
    </span>`;
  }).join('');
}

function openCategoryModal() {
  closeMobileDrawer();
  $('categoryForm')?.reset();
  if ($('categoryError')) {
    $('categoryError').classList.add('hidden');
    $('categoryError').textContent = '';
  }
  renderSavedCategories();
  $('categoryModal')?.classList.remove('hidden');
  document.body.style.overflow = 'hidden';
  setTimeout(() => $('newCategoryInput')?.focus(), 50);
}

function closeCategoryModal() {
  $('categoryModal')?.classList.add('hidden');
  document.body.style.overflow = '';
}

function handleCategorySubmit(event) {
  event.preventDefault();
  const raw = $('newCategoryInput').value.trim();
  const errorEl = $('categoryError');
  errorEl.classList.add('hidden');
  errorEl.textContent = '';

  if (!raw) return;

  const existing = getAllTopics().map(t => t.toLowerCase());
  if (existing.includes(raw.toLowerCase())) {
    errorEl.textContent = `“${raw}” already exists.`;
    errorEl.classList.remove('hidden');
    return;
  }

  const custom = getCustomCategories();
  custom.push(raw);
  saveCustomCategories(custom);
  syncDynamicTopics();
  renderSavedCategories();
  $('newCategoryInput').value = '';
  showToast(`Category “${raw}” created.`);
}

function removeCustomCategory(name) {
  const updated = getCustomCategories().filter(c => c.toLowerCase() !== name.toLowerCase());
  saveCustomCategories(updated);
  syncDynamicTopics();
  renderSavedCategories();
  showToast(`Category “${name}” removed.`);
}

function renderModerationBadge(status, score = 0, isReported = false) {
  const parts = [];
  if (status === 'spam') {
    parts.push(`<span class="spam-badge spam">Spam${score ? ` · ${score}` : ''}</span>`);
  } else if (status === 'pending') {
    parts.push(`<span class="spam-badge pending">Pending${score ? ` · ${score}` : ''}</span>`);
  } else if (status === 'hidden') {
    parts.push(`<span class="spam-badge hidden-status">Hidden</span>`);
  }
  if (isReported) {
    parts.push(`<span class="spam-badge reported">Reported</span>`);
  }
  return parts.join('');
}

let activeShareBlog = null;

function getShareTextAndUrl(blog) {
  const snippet = (blog.excerpt || blog.content || '').trim().slice(0, 140);
  const username = (blog.author_username || currentUser?.username || 'user').trim();
  const slugPath = blog.slug || `${username}/${blog.id}`;
  const url = `${window.location.origin}${window.location.pathname}#/${slugPath}`;
  const title = blog.title || 'Papertrail story';
  const text = snippet ? `“${title}” — ${snippet}` : `“${title}” on Papertrail`;
  return { title, text, url, slugPath };
}

function shareBlogToPlatform(blog, platform) {
  if (!blog) return;
  const { title, text, url } = getShareTextAndUrl(blog);
  const encUrl = encodeURIComponent(url);
  const encText = encodeURIComponent(`${text}\n${url}`);
  const encTitle = encodeURIComponent(title);

  if (platform === 'copy') {
    const copyPayload = `${text}\n${url}`;
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(copyPayload).then(() => {
        showToast('Story link & summary copied!');
      }).catch(() => showToast('Copy failed — try manually.'));
    } else {
      showToast('Copy is not supported in this browser.');
    }
    return;
  }

  const urls = {
    whatsapp: `https://wa.me/?text=${encText}`,
    x: `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encUrl}`,
    linkedin: `https://www.linkedin.com/sharing/share-offsite/?url=${encUrl}`,
    reddit: `https://www.reddit.com/submit?url=${encUrl}&title=${encTitle}`,
    telegram: `https://t.me/share/url?url=${encUrl}&text=${encodeURIComponent(text)}`,
  };
  const target = urls[platform];
  if (!target) return;
  window.open(target, '_blank', 'noopener,noreferrer');
  const labels = {
    whatsapp: 'WhatsApp',
    x: 'X / Twitter',
    linkedin: 'LinkedIn',
    reddit: 'Reddit',
    telegram: 'Telegram',
  };
  showToast(`Opening ${labels[platform] || platform} to share…`);
}

function openShareModal(id) {
  const blog = findBlogById(id);
  if (!blog) return;
  activeShareBlog = blog;
  if ($('shareModalStoryTitle')) $('shareModalStoryTitle').textContent = blog.title;
  if ($('shareModalStoryExcerpt')) $('shareModalStoryExcerpt').textContent = (blog.excerpt || blog.content || '').slice(0, 140);
  if ($('shareSlugUrl')) $('shareSlugUrl').textContent = getShareTextAndUrl(blog).url;
  $('shareModal')?.classList.remove('hidden');
  document.body.style.overflow = 'hidden';
}

function closeShareModal() {
  $('shareModal')?.classList.add('hidden');
  if ($('readerModal')?.classList.contains('hidden') && $('profileModal')?.classList.contains('hidden')) {
    document.body.style.overflow = '';
  }
}

function renderStoryCard(blog) {
  const isOwner = currentUser && Number(blog.owner_id) === Number(currentUser.id);
  const modBadge = renderModerationBadge(blog.moderation_status, blog.spam_score, false);
  const spamNote = (blog.is_spam || blog.moderation_status === 'pending' || blog.moderation_status === 'spam') && blog.spam_reason
    ? `<p class="card-spam-note ${blog.is_spam || blog.moderation_status === 'spam' ? 'is-spam' : ''}">${escapeHTML(blog.spam_reason)}</p>`
    : '';
  const notSpamAction = isOwner
    ? ((blog.is_spam || blog.moderation_status === 'spam' || blog.moderation_status === 'pending')
      ? `<button class="text-action" data-action="approve-blog" data-id="${blog.id}">Approve</button>`
      : `<button class="text-action" data-action="spam-blog" data-id="${blog.id}">Spam</button>`)
    : '';

  const authorLine = blog.author_username
    ? `<div class="card-author-line">
        <button type="button" class="author-link-btn" data-open-profile="${escapeHTML(blog.author_username)}">@${escapeHTML(blog.author_username)}</button>
      </div>`
    : '';

  const cardHero = blog.cover_image || (blog.images && blog.images[0]) || '';
  const coverHtml = cardHero
    ? `<div class="story-card-cover"><img src="${escapeHTML(cardHero)}" alt="${escapeHTML(blog.title)} cover" loading="lazy"></div>`
    : '';
  const photoBadge = blog.images && blog.images.length
    ? ` · <span class="card-comment-count">📷 ${blog.images.length}</span>`
    : '';

  return `
  <article class="story-card clickable-card" data-open-blog-card="${blog.id}" role="button" tabindex="0" aria-label="Read ${escapeHTML(blog.title)}">
    ${coverHtml}
    <div class="card-top">
      <div class="story-meta-badges">
        <span class="category-tag" data-cat="${escapeHTML(blog.category)}">${escapeHTML(blog.category)}</span>
        ${modBadge}
      </div>
      <span class="status-tag ${blog.status}">${blog.status === 'published' ? '● Published' : blog.status === 'scheduled' ? `◷ Scheduled` : '○ Draft'}</span>
    </div>
    ${authorLine}
    <h3>${escapeHTML(blog.title)}</h3>
    <p class="excerpt">${escapeHTML(blog.excerpt || blog.content.slice(0, 150))}</p>
    ${spamNote}
    <div class="card-engage-row">
      <span class="card-date">${formatDate(blog.createdAt)} · <span class="card-comment-count">💬 ${blog.comment_count || 0}</span>${photoBadge}</span>
      <div class="card-mini-engage">
        <button type="button" class="engage-btn ${blog.is_liked ? 'active-like' : ''}" data-action="like-blog" data-id="${blog.id}" title="Like">
          <span>${blog.is_liked ? '♥' : '♡'}</span> <span>${blog.likes_count || 0}</span>
        </button>
        <button type="button" class="engage-btn ${blog.is_bookmarked ? 'active-bookmark' : ''}" data-action="bookmark-blog" data-id="${blog.id}" title="Bookmark">
          <span>${blog.is_bookmarked ? 'Saved' : 'Save'}</span>
        </button>
      </div>
    </div>
    <div class="card-bottom">
      <div class="card-actions">
        <button class="text-action" data-action="read" data-id="${blog.id}">Read</button>
        <button class="text-action" data-action="share-blog" data-id="${blog.id}">Share</button>
        ${isOwner ? `<button class="text-action" data-action="edit" data-id="${blog.id}">Edit</button>` : ''}
        ${notSpamAction}
        ${isOwner ? `<button class="text-action" data-action="delete" data-id="${blog.id}">Delete</button>` : ''}
      </div>
    </div>
  </article>`;
}

function buildStreamQueue(startBlog) {
  const pool = [...(communityBlogs.length ? communityBlogs : blogs)].filter(
    b => !b.is_spam && b.moderation_status !== 'spam'
  );
  const startCat = (startBlog.category || '').toLowerCase();

  // Learn user's preferred categories from blogs they have liked
  const likedCatScores = {};
  likedBlogs.forEach(lb => {
    const c = (lb.category || '').toLowerCase();
    if (c) likedCatScores[c] = (likedCatScores[c] || 0) + 1;
  });

  const stopWords = new Set(['the', 'and', 'for', 'that', 'this', 'with', 'from', 'your', 'about', 'have', 'will', 'into', 'are', 'was', 'blog', 'story']);
  const startTokens = new Set(
    `${startBlog.title} ${startBlog.excerpt || ''} ${startBlog.category}`
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(w => w.length >= 3 && !stopWords.has(w))
  );

  const others = pool
    .filter(b => b.id !== startBlog.id)
    .map(b => {
      let score = 0;
      const bCat = (b.category || '').toLowerCase();
      if (bCat === startCat) score += 20;
      if (likedCatScores[bCat]) score += 6 * Math.min(likedCatScores[bCat], 3);
      const tokens = `${b.title} ${b.excerpt || ''}`.toLowerCase().split(/[^a-z0-9]+/);
      tokens.forEach(t => {
        if (startTokens.has(t)) score += 3;
      });
      return { blog: b, score };
    })
    .sort((a, b) => b.score - a.score || (b.blog.likes_count || 0) - (a.blog.likes_count || 0) || new Date(b.blog.updatedAt) - new Date(a.blog.updatedAt))
    .map(x => x.blog.id);

  return [startBlog.id, ...others];
}

function openStoryStream(blogId) {
  const start = findBlogById(blogId);
  if (!start) return;
  streamStartBlogId = String(blogId);
  streamOrderedIds = buildStreamQueue(start);
  currentView = 'stream';
  $('breadcrumbTitle').textContent = start.title;
  render();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function renderStoryStream() {
  const listEl = $('storyStreamList');
  const topicLabel = $('streamTopicLabel');
  const countLabel = $('streamCountLabel');
  if (!listEl) return;

  const start = findBlogById(streamStartBlogId);
  if (topicLabel) {
    topicLabel.textContent = start ? `${(start.category || 'STORY').toUpperCase()} · CONTINUOUS STREAM` : 'STORY STREAM';
  }
  const ordered = streamOrderedIds.map(id => findBlogById(id)).filter(Boolean);
  if (countLabel) {
    countLabel.textContent = `${ordered.length} ${ordered.length === 1 ? 'story' : 'stories'} · Scroll down for more`;
  }

  listEl.innerHTML = ordered.map((blog, idx) => {
    const isOwner = currentUser && Number(blog.owner_id) === Number(currentUser.id);
    const displayName = blog.author_display_name || blog.author_username || 'Writer';
    const username = blog.author_username || 'writer';
    const initial = displayName[0].toUpperCase();
    const isLast = idx === ordered.length - 1;

    return `
      <div class="stream-slide" data-slide-index="${idx}">
        <article class="stream-story-article" data-stream-id="${blog.id}">
          <div class="stream-story-scroll">
            ${blog.cover_image ? `<div class="stream-story-cover"><img src="${escapeHTML(blog.cover_image)}" alt="${escapeHTML(blog.title)} cover" loading="lazy"></div>` : ''}
            <div class="stream-story-inner">
              <div class="stream-story-author-row">
                <div class="feed-author-cluster" data-open-profile="${escapeHTML(username)}">
                  <span class="feed-avatar">${escapeHTML(initial)}</span>
                  <div class="feed-author-meta">
                    <span class="feed-author-name">${escapeHTML(displayName)}</span>
                    <span class="feed-author-sub">@${escapeHTML(username)} · ${formatDate(blog.createdAt)}</span>
                  </div>
                </div>
                ${isOwner ? '' : `
                  <div style="display:flex;gap:6px;flex-wrap:wrap;">
                    <button type="button" class="mod-action-btn ${blog.is_following_author ? 'approve' : ''}" data-feed-follow="${blog.owner_id}">${blog.is_following_author ? 'Following' : 'Follow'}</button>
                    <button type="button" class="mod-action-btn ${blog.is_subscribed_to_author ? 'approve' : ''}" data-feed-subscribe="${blog.owner_id}">${blog.is_subscribed_to_author ? 'Subscribed' : 'Subscribe'}</button>
                  </div>`}
              </div>

              <div class="feed-post-tags">
                <span class="category-tag" data-cat="${escapeHTML(blog.category)}">${escapeHTML(blog.category)}</span>
                <span class="status-tag ${blog.status}">${blog.status === 'published' ? '● Published' : blog.status === 'scheduled' ? '◷ Scheduled' : '○ Draft'}</span>
              </div>

              <h2 class="stream-story-title">${escapeHTML(blog.title)}</h2>
              ${blog.excerpt ? `<p class="stream-story-excerpt">${escapeHTML(blog.excerpt)}</p>` : ''}
              <div class="stream-story-divider"></div>
              <div class="stream-story-content">${escapeHTML(blog.content || '')}</div>
              ${renderPhotoGallery(blog.images)}
              <div class="stream-swipe-hint">${isLast ? 'You’re all caught up' : `↑ Swipe up for next · ${idx + 1} / ${ordered.length}`}</div>
            </div>
          </div>
          <div class="stream-story-actions">
            <button type="button" class="feed-action-btn ${blog.is_liked ? 'active-like' : ''}" data-feed-like="${blog.id}">
              <span>${blog.is_liked ? '♥' : '♡'}</span><span>${blog.likes_count || 0}</span>
            </button>
            ${(blog.likes_count || 0) > 0 ? `<button type="button" class="text-action" style="font-size:12px;" data-open-likers="${blog.id}">Likes</button>` : ''}
            <button type="button" class="feed-action-btn" data-feed-comment="${blog.id}">
              <span>💬</span><span>${blog.comment_count || 0}</span>
            </button>
            <button type="button" class="feed-action-btn ${blog.is_bookmarked ? 'active-bookmark' : ''}" data-feed-bookmark="${blog.id}">
              <span>🔖</span><span>${blog.is_bookmarked ? 'Saved' : 'Save'}</span>
            </button>
            <button type="button" class="feed-action-btn" data-feed-share="${blog.id}">
              <span>↗</span><span>Share</span>
            </button>
            ${isOwner ? '' : `<button type="button" class="feed-action-btn" data-report-blog="${blog.id}" title="Report spam or abuse"><span>⚑</span></button>`}
          </div>
        </article>
      </div>
    `;
  }).join('');

  listEl.scrollTop = 0;
  if (countLabel) {
    countLabel.textContent = ordered.length ? `1 / ${ordered.length} · Swipe up for next` : '0 stories';
  }
}

function renderFeedCardHtml(blog) {
  const displayName = blog.author_display_name || blog.author_username || 'Writer';
  const username = blog.author_username || 'writer';
  const initial = displayName[0].toUpperCase();
  const thumbUrl = blog.cover_image || (blog.images && blog.images[0]) || '';
  const thumbHtml = thumbUrl
    ? `<img src="${escapeHTML(thumbUrl)}" alt="${escapeHTML(blog.title)}" loading="lazy">`
    : `<div class="yt-thumb-fallback"><span>${escapeHTML(blog.category || 'STORY')}</span><strong>${escapeHTML(blog.title)}</strong></div>`;

  return `
    <article class="yt-feed-card" data-feed-post="${blog.id}">
      <div class="yt-thumb" data-open-feed-reader="${blog.id}">
        ${thumbHtml}
      </div>
      <div class="yt-card-body">
        <span class="comment-avatar" data-open-profile="${escapeHTML(username)}" style="cursor:pointer;flex-shrink:0;">${escapeHTML(initial)}</span>
        <div class="yt-card-meta">
          <h3 class="yt-card-title" data-open-feed-reader="${blog.id}">${escapeHTML(blog.title)}</h3>
          <span class="yt-card-author" data-open-profile="${escapeHTML(username)}">@${escapeHTML(username)}</span>
          <span class="yt-card-sub">${escapeHTML(blog.category)} · ${formatDate(blog.createdAt)}${blog.images?.length ? ` · 📷 ${blog.images.length}` : ''}</span>
        </div>
      </div>
      <div class="yt-card-actions">
        <button type="button" class="feed-action-btn ${blog.is_liked ? 'active-like' : ''}" data-feed-like="${blog.id}">
          <span>${blog.is_liked ? '♥' : '♡'}</span><span>${blog.likes_count || 0}</span>
        </button>
        <button type="button" class="feed-action-btn" data-feed-comment="${blog.id}">
          <span>💬</span><span>${blog.comment_count || 0}</span>
        </button>
        <button type="button" class="feed-action-btn ${blog.is_bookmarked ? 'active-bookmark' : ''}" data-feed-bookmark="${blog.id}">
          <span>🔖</span>
        </button>
        <button type="button" class="feed-action-btn" data-feed-share="${blog.id}">
          <span>↗</span>
        </button>
      </div>
    </article>
  `;
}

function getSimilarBlogs(sourceBlog, allList) {
  if (!sourceBlog) return [];
  const stopWords = new Set(['the', 'and', 'for', 'that', 'this', 'with', 'from', 'your', 'about', 'have', 'will', 'into', 'are', 'was', 'were', 'blog', 'story']);
  const sourceTokens = new Set(
    `${sourceBlog.title} ${sourceBlog.excerpt || ''} ${sourceBlog.category}`
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(w => w.length >= 3 && !stopWords.has(w))
  );
  const srcCat = (sourceBlog.category || '').toLowerCase();

  return allList
    .filter(b => b.id !== sourceBlog.id)
    .map(b => {
      let score = 0;
      if ((b.category || '').toLowerCase() === srcCat) score += 5;
      const tokens = `${b.title} ${b.excerpt || ''}`.toLowerCase().split(/[^a-z0-9]+/);
      tokens.forEach(t => {
        if (sourceTokens.has(t)) score += 2;
      });
      return { blog: b, score };
    })
    .filter(x => x.score > 0)
    .sort((a, b) => b.score - a.score || (b.blog.likes_count || 0) - (a.blog.likes_count || 0))
    .slice(0, 6)
    .map(x => x.blog);
}

function renderSimilarFeedShelf() {
  const section = $('similarFeedSection');
  const stream = $('similarFeedStream');
  const heading = $('similarFeedHeading');
  if (!section || !stream) return;

  if (!lastLikedBlogId) {
    section.classList.add('hidden');
    return;
  }
  const source = findBlogById(lastLikedBlogId);
  if (!source) {
    section.classList.add('hidden');
    return;
  }

  const similar = getSimilarBlogs(source, communityBlogs.length ? communityBlogs : blogs);
  if (!similar.length) {
    section.classList.add('hidden');
    return;
  }

  if (heading) heading.textContent = `Similar to “${source.title}” (${source.category})`;
  stream.innerHTML = similar.map(renderFeedCardHtml).join('');
  section.classList.remove('hidden');
}

function renderSocialFeed() {
  const stream = $('socialFeedStream');
  if (!stream) return;
  const query = ($('feedSearchInput')?.value || '').trim().toLowerCase();
  const list = [...communityBlogs]
    .filter(b => !query || [b.title, b.excerpt, b.content, b.category, b.author_username, b.author_display_name].join(' ').toLowerCase().includes(query))
    .sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));

  if (!list.length) {
    stream.innerHTML = `<div class="mod-empty" style="grid-column:1/-1;">${communityFeedScope === 'following' ? 'No posts from people you follow yet. Switch to “For you · All” or follow writers in Members.' : 'No stories in the feed yet.'}</div>`;
    $('similarFeedSection')?.classList.add('hidden');
    return;
  }

  stream.innerHTML = list.map(renderFeedCardHtml).join('');
  renderSimilarFeedShelf();
}

function render() {
  syncDynamicTopics();
  updateStats();

  const isModView = currentView === 'moderation';
  const isProfileView = currentView === 'profile';
  const isCommunityView = currentView === 'community';
  const isFeedView = currentView === 'feed';
  const isNotifView = currentView === 'notifications';
  const isNewsletterView = currentView === 'newsletters';
  const isMembersView = currentView === 'members';
  const isMessagesView = currentView === 'messages';
  const isStreamView = currentView === 'stream';

  document.querySelector('.spark-card')?.classList.toggle('hidden', isFeedView || isNotifView || isNewsletterView || isMembersView || isMessagesView || isStreamView);
  document.querySelector('.stats-row')?.classList.toggle('hidden', isFeedView || isNotifView || isNewsletterView || isMembersView || isMessagesView || isStreamView);
  document.querySelector('.hero-header')?.classList.toggle('hidden', isStreamView);
  $('storiesSection')?.classList.toggle('hidden', isModView || isProfileView || isFeedView || isNotifView || isNewsletterView || isMembersView || isMessagesView || isStreamView);
  $('feedSection')?.classList.toggle('hidden', !isFeedView);
  $('storyStreamSection')?.classList.toggle('hidden', !isStreamView);
  $('notificationsSection')?.classList.toggle('hidden', !isNotifView);
  $('newslettersSection')?.classList.toggle('hidden', !isNewsletterView);
  $('membersSection')?.classList.toggle('hidden', !isMembersView);
  $('messagesSection')?.classList.toggle('hidden', !isMessagesView);
  $('moderationSection')?.classList.toggle('hidden', !isModView);
  $('profileSection')?.classList.toggle('hidden', !isProfileView);
  $('communityTabs')?.classList.toggle('hidden', !isCommunityView);
  $('spamFilterSelect')?.classList.toggle('hidden', isCommunityView || currentView === 'bookmarks' || currentView === 'likes');

  if (isStreamView) {
    renderStoryStream();
    return;
  }
  if (isMembersView) {
    renderMembersDirectory();
    return;
  }
  if (isMessagesView) {
    renderDmSidebar();
    return;
  }
  if (isNotifView) {
    renderNotificationsSection();
    return;
  }
  if (isNewsletterView) {
    renderNewslettersSection();
    return;
  }
  if (isFeedView) {
    renderSocialFeed();
    return;
  }
  if (isModView) {
    renderModerationQueue();
    return;
  }
  if (isProfileView) {
    renderProfileSection();
    return;
  }

  const list = visibleBlogs();
  $('storiesGrid').innerHTML = list.map(renderStoryCard).join('');
  const empty = list.length === 0;
  $('emptyState').classList.toggle('hidden', !empty);
  $('storiesGrid').classList.toggle('hidden', empty);
  $('resultLabel').textContent = `${list.length} ${list.length === 1 ? 'story' : 'stories'} · ${isCommunityView ? 'Discover community writing.' : currentView === 'bookmarks' ? 'Your saved reading list.' : currentView === 'likes' ? 'Stories you liked.' : 'Browse and manage your writing.'}`;
  if (empty && currentView === 'community') {
    $('emptyTitle').textContent = communityFeedScope === 'following' ? 'No stories from people you follow yet.' : 'No published community stories yet.';
    $('emptyText').textContent = communityFeedScope === 'following' ? 'Follow writers in My profile or switch to All published.' : 'Publish a story to start the community feed!';
    $('emptyCreateBtn').textContent = '＋ Write a story';
  } else if (empty && currentView === 'bookmarks') {
    $('emptyTitle').textContent = 'No bookmarks yet.';
    $('emptyText').textContent = 'Click Save on any story card or inside the reader to bookmark it.';
    $('emptyCreateBtn').textContent = 'Explore community';
  } else if (empty && currentView === 'likes') {
    $('emptyTitle').textContent = 'No liked stories yet.';
    $('emptyText').textContent = 'Tap ♡ Like on any story card, feed post, or inside the reader to save it here.';
    $('emptyCreateBtn').textContent = 'Explore feed';
  } else if (empty && currentView === 'spam') {
    $('emptyTitle').textContent = 'No spam stories detected.';
    $('emptyText').textContent = 'Your spam filter is clean. Use Re-scan in Moderation anytime.';
    $('emptyCreateBtn').textContent = '＋ Write a story';
  } else if (empty && (blogs.length || $('searchInput').value || currentCategory !== 'All')) {
    $('emptyTitle').textContent = 'No stories found.';
    $('emptyText').textContent = 'Try another search, category, or spam filter option.';
    $('emptyCreateBtn').textContent = '＋ Create a story';
  } else {
    $('emptyTitle').textContent = 'A blank page is full of possibility.';
    $('emptyText').textContent = 'Create your first story and let the ideas flow.';
    $('emptyCreateBtn').textContent = '＋ Write your first story';
  }
}

// =========================================================
// Members Directory, Direct Messages (Mutual) & @Mentions
// =========================================================
async function loadWritersQuietly() {
  if (!getToken()) return;
  try {
    const res = await fetch(`${API_ROOT}/community/writers`, { headers: authHeaders() });
    if (res.ok) {
      writersList = await res.json();
      updateStats();
    }
  } catch (err) {
    console.error(err);
  }
}

function renderMembersDirectory() {
  const grid = $('membersDirectoryGrid');
  if (!grid) return;
  const query = ($('membersSearchInput')?.value || '').trim().toLowerCase();
  const list = writersList.filter(w =>
    !query || [w.username, w.display_name, w.bio].join(' ').toLowerCase().includes(query)
  );
  if ($('membersTotalPill')) $('membersTotalPill').textContent = writersList.length;

  grid.innerHTML = list.length
    ? list.map(w => `
      <div class="writer-card">
        <div class="writer-card-top">
          <div class="writer-card-id" data-open-profile="${escapeHTML(w.username)}">
            <span class="comment-avatar">${escapeHTML((w.display_name || w.username || '?')[0].toUpperCase())}</span>
            <div>
              <strong>${escapeHTML(w.display_name || w.username)}</strong>
              <span>@${escapeHTML(w.username)}</span>
            </div>
          </div>
          ${w.is_self ? `<span class="verified-pill">You</span>` : w.is_mutual ? `<span class="spam-badge approved">Mutual</span>` : ''}
        </div>
        <p class="writer-card-bio">${escapeHTML(w.bio || 'Member on Papertrail.')}</p>
        <span class="writer-card-stats">${w.followers_count} followers · ${w.following_count} following · ${w.published_count} stories</span>
        ${w.is_self ? '' : `
          <div style="display:flex;gap:6px;flex-wrap:wrap;padding-top:4px;">
            <button type="button" class="mod-action-btn ${w.is_following ? 'approve' : ''}" data-member-follow="${w.id}">${w.is_following ? 'Following' : 'Follow'}</button>
            <button type="button" class="mod-action-btn ${w.is_subscribed ? 'approve' : ''}" data-member-sub="${w.id}">${w.is_subscribed ? 'Subscribed' : 'Subscribe'}</button>
            ${w.is_mutual ? `<button type="button" class="primary-btn" style="padding:5px 11px;font-size:12px;" data-member-dm="${w.id}">Message</button>` : ''}
          </div>`}
      </div>
    `).join('')
    : `<div class="mod-empty">No matching members found.</div>`;
}

async function loadDmUnreadCount() {
  if (!getToken()) return;
  try {
    const res = await fetch(`${API_ROOT}/messages/unread-count`, { headers: authHeaders() });
    if (res.ok) {
      const data = await res.json();
      dmUnreadCount = data.unread_count || 0;
      updateStats();
    }
  } catch (err) {
    console.error(err);
  }
}

async function loadDmConversations(autoSelectUserId = null) {
  if (!getToken()) return;
  try {
    const res = await fetch(`${API_ROOT}/messages/conversations`, { headers: authHeaders() });
    if (!res.ok) throw new Error('Could not load conversations');
    dmConversations = await res.json();
    dmUnreadCount = dmConversations.reduce((s, c) => s + (c.unread_count || 0), 0);
    updateStats();
    renderDmSidebar();
    if (autoSelectUserId) {
      const target = dmConversations.find(c => Number(c.user.id) === Number(autoSelectUserId));
      if (target) await openDmThread(target.user);
    } else if (activeDmUser) {
      const target = dmConversations.find(c => Number(c.user.id) === Number(activeDmUser.id));
      if (target) await openDmThread(target.user);
    }
  } catch (err) {
    console.error(err);
    showToast('Could not load messages.');
  }
}

function renderDmSidebar() {
  const listEl = $('dmConversationsList');
  if (!listEl) return;
  if ($('dmMutualCountLabel')) {
    $('dmMutualCountLabel').textContent = `${dmConversations.length} mutual`;
  }
  listEl.innerHTML = dmConversations.length
    ? dmConversations.map(c => {
      const u = c.user;
      const active = activeDmUser && Number(activeDmUser.id) === Number(u.id);
      return `
        <button type="button" class="dm-conv-item ${active ? 'active' : ''}" data-dm-user-id="${u.id}">
          <span class="comment-avatar">${escapeHTML((u.display_name || u.username || '?')[0].toUpperCase())}</span>
          <div class="dm-conv-meta">
            <strong>@${escapeHTML(u.username)}</strong>
            <span class="dm-conv-preview">${escapeHTML(c.last_message || 'Say hello!')}</span>
          </div>
          ${c.unread_count ? `<span class="nav-badge badge-warn">${c.unread_count}</span>` : ''}
        </button>
      `;
    }).join('')
    : `<div class="mod-empty" style="margin:12px;">No mutual followers yet. Follow members who follow you back to unlock DMs.</div>`;
}

async function openDmThread(user) {
  activeDmUser = user;
  renderDmSidebar();
  if ($('dmChatHeader')) {
    $('dmChatHeader').innerHTML = `
      <div style="display:flex;align-items:center;gap:8px;cursor:pointer;" data-open-profile="${escapeHTML(user.username)}">
        <span class="comment-avatar">${escapeHTML((user.display_name || user.username || '?')[0].toUpperCase())}</span>
        <div>
          <strong style="display:block;font-size:14px;">${escapeHTML(user.display_name || user.username)}</strong>
          <span class="comment-date">@${escapeHTML(user.username)} · Mutual</span>
        </div>
      </div>
    `;
  }
  $('dmComposerForm')?.classList.remove('hidden');

  try {
    const res = await fetch(`${API_ROOT}/messages/${user.id}`, { headers: authHeaders() });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      if (res.status === 403) {
        $('dmThread').innerHTML = `<div class="mod-empty" style="margin:auto;">Follow each other to message @${escapeHTML(user.username)}.</div>`;
        $('dmComposerForm')?.classList.add('hidden');
      }
      throw new Error(err.detail || 'Cannot open chat');
    }
    const msgs = await res.json();
    const signature = msgs.map(m => `${m.id}:${m.is_read}`).join(',');
    lastDmMessageIds = signature;
    renderDmMessages(msgs, user.username);
    await loadDmUnreadCount();
  } catch (err) {
    showToast(err.message || 'Could not load conversation.');
  }
}

function renderDmMessages(msgs, otherUsername) {
  const threadEl = $('dmThread');
  if (!threadEl) return;
  const prevScroll = threadEl.scrollTop;
  const nearBottom = threadEl.scrollHeight - threadEl.scrollTop - threadEl.clientHeight < 140;
  threadEl.innerHTML = msgs.length
    ? msgs.map(m => {
      const isMine = currentUser && Number(m.sender_id) === Number(currentUser.id);
      const dateStr = m.created_at.endsWith('Z') ? m.created_at : `${m.created_at}Z`;
      const timeStr = new Date(dateStr).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const receipt = isMine ? (m.pending ? ' · …' : m.is_read ? ' · ✓✓' : ' · ✓') : '';
      return `<div class="dm-bubble ${isMine ? 'mine' : 'theirs'}"><span class="dm-bubble-text">${escapeHTML(m.content)}</span><span class="dm-bubble-time">${timeStr}${receipt}</span></div>`;
    }).join('')
    : `<div class="mod-empty" style="margin:auto;">Start the conversation with @${escapeHTML(otherUsername)}!</div>`;
  if (nearBottom || msgs.length <= 20) {
    threadEl.scrollTop = threadEl.scrollHeight;
  } else {
    threadEl.scrollTop = prevScroll;
  }
}

async function pollLiveDmThread() {
  if (!getToken() || currentView !== 'messages') return;
  try {
    const convRes = await fetch(`${API_ROOT}/messages/conversations`, { headers: authHeaders() });
    if (convRes.ok) {
      dmConversations = await convRes.json();
      dmUnreadCount = dmConversations.reduce((s, c) => s + (c.unread_count || 0), 0);
      updateStats();
      renderDmSidebar();
    }
    if (activeDmUser) {
      const res = await fetch(`${API_ROOT}/messages/${activeDmUser.id}`, { headers: authHeaders() });
      if (res.ok) {
        const msgs = await res.json();
        const sig = msgs.map(m => `${m.id}:${m.is_read}`).join(',');
        if (sig !== lastDmMessageIds) {
          lastDmMessageIds = sig;
          renderDmMessages(msgs, activeDmUser.username);
        }
      }
    }
  } catch {
    // Silent background sync
  }
}

async function handleSendDm(event) {
  event.preventDefault();
  if (!activeDmUser || isSendingDm) return;
  const input = $('dmMessageInput');
  const sendBtn = $('dmSendBtn');
  const content = (input?.value || '').trim();
  if (!content) return;

  isSendingDm = true;
  if (sendBtn) sendBtn.disabled = true;
  if (input) input.value = '';

  // Optimistic instant bubble so chat feels 0ms responsive and prevents double-sends
  const threadEl = $('dmThread');
  const optimistic = document.createElement('div');
  optimistic.className = 'dm-bubble mine';
  optimistic.innerHTML = `<span class="dm-bubble-text">${escapeHTML(content)}</span><span class="dm-bubble-time">Sending…</span>`;
  if (threadEl) {
    threadEl.querySelector('.mod-empty')?.remove();
    threadEl.appendChild(optimistic);
    threadEl.scrollTop = threadEl.scrollHeight;
  }

  try {
    const res = await fetch(`${API_ROOT}/messages/${activeDmUser.id}`, {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ content }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.detail || 'Could not send message');
    }
    await pollLiveDmThread();
  } catch (err) {
    optimistic.remove();
    if (input) input.value = content;
    showToast(err.message || 'Could not send message.');
  } finally {
    isSendingDm = false;
    if (sendBtn) sendBtn.disabled = false;
    input?.focus();
  }
}

let globalSearchTimer = null;

async function runGlobalSearch(rawQuery) {
  const dropdown = $('globalSearchDropdown');
  if (!dropdown) return;
  const q = (rawQuery || '').trim();
  if (!q) {
    dropdown.classList.add('hidden');
    dropdown.innerHTML = '';
    return;
  }
  if (!getToken()) {
    dropdown.classList.add('hidden');
    return;
  }

  try {
    const res = await fetch(`${API_ROOT}/community/search?q=${encodeURIComponent(q)}`, {
      headers: authHeaders(),
    });
    if (!res.ok) throw new Error('Search failed');
    const data = await res.json();
    const users = data.users || [];
    const foundBlogs = (data.blogs || []).map(normalizeBlog);

    // Keep matched blogs findable when opened
    foundBlogs.forEach(fb => {
      if (!findBlogById(fb.id)) communityBlogs.push(fb);
    });

    if (!users.length && !foundBlogs.length) {
      dropdown.innerHTML = `<div class="gsearch-empty">No users or blogs found for “${escapeHTML(q)}”.</div>`;
      dropdown.classList.remove('hidden');
      return;
    }

    const parts = [];
    if (users.length) {
      parts.push(`<div class="gsearch-group-label">USERS</div>`);
      parts.push(...users.map(u => `
        <button type="button" class="gsearch-item" data-gsearch-user="${escapeHTML(u.username)}">
          <span class="comment-avatar" style="width:30px;height:30px;font-size:12px;">${escapeHTML((u.display_name || u.username || '?')[0].toUpperCase())}</span>
          <div class="gsearch-item-meta">
            <strong>${escapeHTML(u.display_name || u.username)}</strong>
            <span>@${escapeHTML(u.username)} · ${u.followers_count} followers</span>
          </div>
          ${u.is_mutual ? `<span class="spam-badge approved">Mutual</span>` : ''}
        </button>
      `));
    }
    if (foundBlogs.length) {
      parts.push(`<div class="gsearch-group-label">BLOGS</div>`);
      parts.push(...foundBlogs.map(b => {
        const thumb = b.cover_image || (b.images && b.images[0]) || '';
        const thumbEl = thumb
          ? `<img class="gsearch-blog-thumb" src="${escapeHTML(thumb)}" alt="">`
          : `<span class="comment-avatar" style="width:44px;height:30px;border-radius:6px;font-size:11px;">${escapeHTML((b.category || 'B')[0].toUpperCase())}</span>`;
        return `
          <button type="button" class="gsearch-item" data-gsearch-blog="${b.id}">
            ${thumbEl}
            <div class="gsearch-item-meta">
              <strong>${escapeHTML(b.title)}</strong>
              <span>@${escapeHTML(b.author_username)} · ${escapeHTML(b.category)}</span>
            </div>
          </button>
        `;
      }));
    }
    dropdown.innerHTML = parts.join('');
    dropdown.classList.remove('hidden');
  } catch (err) {
    console.error(err);
  }
}

function updateMentionDropdown(textarea) {
  const dropdown = $('mentionDropdown');
  if (!dropdown || !textarea) return;
  const pos = textarea.selectionStart ?? textarea.value.length;
  const before = textarea.value.slice(0, pos);
  const match = before.match(/@([a-zA-Z0-9_.-]*)$/);
  if (!match) {
    dropdown.classList.add('hidden');
    return;
  }
  const q = match[1].toLowerCase();
  const candidates = writersList
    .filter(w => w.username && w.username.toLowerCase().includes(q))
    .slice(0, 6);

  if (!candidates.length) {
    dropdown.classList.add('hidden');
    return;
  }

  dropdown.innerHTML = candidates.map(w => `
    <button type="button" class="mention-option" data-insert-mention="${escapeHTML(w.username)}">
      <span class="comment-avatar" style="width:24px;height:24px;font-size:11px;">${escapeHTML((w.display_name || w.username)[0].toUpperCase())}</span>
      <strong>@${escapeHTML(w.username)}</strong>
      <span>${escapeHTML(w.display_name || '')}</span>
    </button>
  `).join('');
  dropdown.classList.remove('hidden');
}

function insertMentionIntoComment(username) {
  const textarea = $('commentInput');
  const dropdown = $('mentionDropdown');
  if (!textarea) return;
  const pos = textarea.selectionStart ?? textarea.value.length;
  const before = textarea.value.slice(0, pos).replace(/@([a-zA-Z0-9_.-]*)$/, `@${username} `);
  const after = textarea.value.slice(pos);
  textarea.value = before + after;
  textarea.focus();
  textarea.setSelectionRange(before.length, before.length);
  dropdown?.classList.add('hidden');
}

// =========================================================
// Notifications, News Article Alerts, Email & Push
// =========================================================
function playNotifChime() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.08);
    gain.gain.setValueAtTime(0.05, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.22);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.22);
  } catch {
    // Ignore autoplay restrictions before user interaction
  }
}

let swRegistration = null;

if ('serviceWorker' in navigator && (window.location.protocol === 'http:' || window.location.protocol === 'https:')) {
  navigator.serviceWorker.register('sw.js').then(reg => {
    swRegistration = reg;
  }).catch(() => {});

  navigator.serviceWorker.addEventListener('message', event => {
    if (event.data?.type === 'pt_notif_click') {
      const d = event.data.data || {};
      if (d.blog_id) openReader(d.blog_id);
      else if (d.is_dm) setView('messages');
      else setView('notifications');
    }
  });
}

async function triggerBrowserPush(title, body, notif = null) {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;

  const isDm = (title || '').toLowerCase().includes('new message from');
  const options = {
    body: body || '',
    icon: 'assets/papertrail-logo.svg',
    badge: 'assets/papertrail-logo.svg',
    tag: notif?.id ? `papertrail-${notif.id}` : `papertrail-${Date.now()}`,
    renotify: true,
    requireInteraction: false,
    data: {
      blog_id: notif?.blog_id || null,
      is_dm: isDm,
    },
  };

  // Prefer Service Worker showNotification — works reliably with macOS Notification Center
  try {
    const reg = swRegistration || (await navigator.serviceWorker?.getRegistration?.());
    if (reg && reg.showNotification) {
      await reg.showNotification(title, options);
      return;
    }
  } catch {
    // Fallback to Notification constructor below
  }

  try {
    const n = new Notification(title, options);
    n.onclick = () => {
      window.focus();
      if (options.data.blog_id) openReader(options.data.blog_id);
      else if (isDm) setView('messages');
      else setView('notifications');
      n.close();
    };
  } catch {
    // Ignore if blocked in file:// context
  }
}

function updatePushButtonState() {
  const btn = $('enablePushBtn');
  if (!btn) return;
  if (typeof Notification === 'undefined') {
    btn.textContent = 'Push unavailable';
    btn.disabled = true;
  } else if (Notification.permission === 'granted') {
    btn.textContent = 'OS notifications ON ✓';
    btn.classList.add('approve');
  } else if (Notification.permission === 'denied') {
    btn.textContent = 'OS alerts blocked';
  } else {
    btn.textContent = 'Enable OS notifications';
  }
}

async function requestBrowserPushPermission() {
  if (typeof Notification === 'undefined') {
    showToast('Browser push notifications are not supported in this browser.');
    return;
  }
  const perm = await Notification.requestPermission();
  updatePushButtonState();
  if (perm === 'granted') {
    showToast('Native Papertrail notifications enabled!');
    triggerBrowserPush('Papertrail Notifications Active', 'You will get pop-out alerts for likes, comments, DMs, and new stories.');
  } else {
    showToast('Push permission denied or dismissed.');
  }
}

function showPapertrailPopup(notif) {
  const stack = $('ptNotifStack');
  if (!stack || !notif) return;

  const popup = document.createElement('div');
  popup.className = 'pt-notif-popup';
  popup.innerHTML = `
    <div class="pt-notif-logo"><img src="assets/papertrail-logo.svg" alt="Papertrail"></div>
    <div class="pt-notif-body">
      <span class="pt-notif-brand">Papertrail</span>
      <span class="pt-notif-title">${escapeHTML(notif.title || 'New notification')}</span>
      <span class="pt-notif-msg">${escapeHTML(notif.message || '')}</span>
    </div>
    <button type="button" class="pt-notif-close" aria-label="Dismiss">✕</button>
  `;

  popup.addEventListener('click', e => {
    if (e.target.closest('.pt-notif-close')) {
      popup.remove();
      return;
    }
    popup.remove();
    if (notif.blog_id) {
      openReader(notif.blog_id);
    } else if ((notif.title || '').toLowerCase().includes('new message from')) {
      setView('messages');
    } else {
      setView('notifications');
    }
  });

  stack.prepend(popup);
  while (stack.children.length > 4) {
    stack.lastElementChild?.remove();
  }
  setTimeout(() => popup.remove(), 6000);
}

async function loadNotifications(showPopupsForNew = false) {
  if (!getToken()) return;
  try {
    const res = await fetch(`${API_ROOT}/notifications/`, { headers: authHeaders() });
    if (res.status === 401 || !res.ok) return;
    const data = await res.json();
    const list = data.notifications || [];
    const maxId = list.reduce((m, n) => Math.max(m, Number(n.id || 0)), 0);

    if (notifInitialLoaded && showPopupsForNew && maxId > lastSeenNotifId) {
      const fresh = list
        .filter(n => Number(n.id || 0) > lastSeenNotifId && !n.is_read)
        .slice(0, 3)
        .reverse();
      fresh.forEach(n => {
        showPapertrailPopup(n);
        triggerBrowserPush(n.title, n.message, n);
      });
      if (fresh.length) playNotifChime();
    }

    lastSeenNotifId = Math.max(lastSeenNotifId, maxId);
    notifInitialLoaded = true;
    notificationsList = list;
    unreadNotifCount = data.unread_count || 0;
    updateStats();
  } catch (err) {
    console.error(err);
  }
}

async function loadNotificationsCenter() {
  if (!getToken()) return;
  try {
    const [notifRes, prefsRes, alertsRes] = await Promise.all([
      fetch(`${API_ROOT}/notifications/`, { headers: authHeaders() }),
      fetch(`${API_ROOT}/notifications/preferences`, { headers: authHeaders() }),
      fetch(`${API_ROOT}/notifications/alerts`, { headers: authHeaders() }),
    ]);
    if (notifRes.ok) {
      const data = await notifRes.json();
      notificationsList = data.notifications || [];
      unreadNotifCount = data.unread_count || 0;
    }
    if (prefsRes.ok) {
      notifPrefs = await prefsRes.json();
    }
    if (alertsRes.ok) {
      articleAlerts = await alertsRes.json();
    }
    updateStats();
    renderNotificationsSection();
  } catch (err) {
    console.error(err);
    showToast('Could not load notifications.');
  }
}

function renderNotificationsSection() {
  updatePushButtonState();
  const catSelect = $('alertCategorySelect');
  if (catSelect) {
    const topics = ['All', ...getAllTopics()];
    catSelect.innerHTML = topics.map(t => `<option value="${escapeHTML(t)}">${escapeHTML(t === 'All' ? 'All categories' : t)}</option>`).join('');
  }

  if (notifPrefs) {
    if ($('prefEmailEnabled')) $('prefEmailEnabled').checked = Boolean(notifPrefs.email_enabled);
    if ($('prefPushEnabled')) $('prefPushEnabled').checked = Boolean(notifPrefs.push_enabled);
    if ($('prefNewsAlertsEnabled')) $('prefNewsAlertsEnabled').checked = Boolean(notifPrefs.news_alerts_enabled);
    if ($('prefCommentAlertsEnabled')) $('prefCommentAlertsEnabled').checked = Boolean(notifPrefs.comment_alerts_enabled);
    if ($('prefSocialAlertsEnabled')) $('prefSocialAlertsEnabled').checked = Boolean(notifPrefs.like_alerts_enabled || notifPrefs.follow_alerts_enabled);
    if ($('prefNewsletterAlertsEnabled')) $('prefNewsletterAlertsEnabled').checked = Boolean(notifPrefs.newsletter_enabled);
  }

  if ($('articleAlertsList')) {
    $('articleAlertsList').innerHTML = articleAlerts.length
      ? articleAlerts.map(a => `
        <div class="alert-rule-row ${a.is_active ? '' : 'paused'}">
          <div>
            <strong>${escapeHTML(a.keyword || 'Any story')}</strong>
            <span class="comment-date"> · ${escapeHTML(a.category)} · ${a.email_notify ? 'Email' : ''}${a.email_notify && a.push_notify ? ' + ' : ''}${a.push_notify ? 'Push' : ''}</span>
          </div>
          <div style="display:flex;gap:6px;">
            <button type="button" class="mod-action-btn ${a.is_active ? 'approve' : ''}" data-toggle-alert="${a.id}">${a.is_active ? 'Active' : 'Paused'}</button>
            <button type="button" class="mod-action-btn spam" data-delete-alert="${a.id}">Delete</button>
          </div>
        </div>
      `).join('')
      : `<div class="mod-empty">No article alerts yet. Add a keyword or topic above!</div>`;
  }

  if ($('notifInboxCountLabel')) {
    $('notifInboxCountLabel').textContent = `${notificationsList.length} total · ${unreadNotifCount} unread`;
  }
  if ($('notifSummary')) {
    $('notifSummary').textContent = unreadNotifCount
      ? `You have ${unreadNotifCount} unread notification${unreadNotifCount === 1 ? '' : 's'}.`
      : 'You are all caught up.';
  }

  if ($('notificationsList')) {
    $('notificationsList').innerHTML = notificationsList.length
      ? notificationsList.map(n => {
        const typeLabel = {
          news_alert: 'Article alert',
          comment: 'Comment',
          like: 'Like',
          follow: 'Follower',
          newsletter: 'Newsletter',
          system: 'System',
        }[n.type] || n.type;
        const channels = [];
        if (n.channel_email) channels.push('<span class="spam-badge approved">Email sent</span>');
        if (n.channel_push) channels.push('<span class="spam-badge pending">Push</span>');
        const dateStr = n.created_at.endsWith('Z') ? n.created_at : `${n.created_at}Z`;
        return `
          <div class="mod-card notif-card ${n.is_read ? '' : 'unread'}">
            <div class="mod-card-head">
              <div class="story-meta-badges">
                <span class="category-tag">${escapeHTML(typeLabel)}</span>
                <span class="mod-card-title">${escapeHTML(n.title)}</span>
                ${channels.join('')}
              </div>
              <span class="comment-date">${formatDate(dateStr)}</span>
            </div>
            <p class="mod-card-body">${escapeHTML(n.message)}</p>
            <div class="mod-card-actions">
              ${n.blog_id ? `<button type="button" class="mod-action-btn" data-notif-open-blog="${n.blog_id}">Open story</button>` : ''}
              ${n.is_read ? '' : `<button type="button" class="mod-action-btn approve" data-notif-read="${n.id}">Mark read</button>`}
              <button type="button" class="mod-action-btn spam" data-notif-del="${n.id}">Delete</button>
            </div>
          </div>
        `;
      }).join('')
      : `<div class="mod-empty">No notifications yet. Try clicking “Send test alert” above!</div>`;
  }
}

async function saveNotificationPrefs(event) {
  event.preventDefault();
  const social = $('prefSocialAlertsEnabled').checked;
  const payload = {
    email_enabled: $('prefEmailEnabled').checked,
    push_enabled: $('prefPushEnabled').checked,
    news_alerts_enabled: $('prefNewsAlertsEnabled').checked,
    comment_alerts_enabled: $('prefCommentAlertsEnabled').checked,
    like_alerts_enabled: social,
    follow_alerts_enabled: social,
    newsletter_enabled: $('prefNewsletterAlertsEnabled').checked,
  };
  try {
    const res = await fetch(`${API_ROOT}/notifications/preferences`, {
      method: 'PUT',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error('Save failed');
    notifPrefs = await res.json();
    showToast('Notification preferences saved.');
  } catch (err) {
    console.error(err);
    showToast('Could not save preferences.');
  }
}

async function handleSendTestNotification() {
  try {
    const res = await fetch(`${API_ROOT}/notifications/test-push`, {
      method: 'POST',
      headers: authHeaders(),
    });
    if (!res.ok) throw new Error('Test failed');
    const created = await res.json();
    showPapertrailPopup(created);
    triggerBrowserPush(created.title, created.message);
    showToast('Papertrail pop-out notification sent!');
    await loadNotificationsCenter();
  } catch (err) {
    console.error(err);
    showToast('Could not send test notification.');
  }
}

async function handleCreateArticleAlert(event) {
  event.preventDefault();
  const keyword = $('alertKeywordInput').value.trim();
  const category = $('alertCategorySelect').value || 'All';
  try {
    const res = await fetch(`${API_ROOT}/notifications/alerts`, {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        keyword,
        category,
        email_notify: $('alertEmailCheck').checked,
        push_notify: $('alertPushCheck').checked,
      }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.detail || 'Could not create alert');
    }
    $('articleAlertForm').reset();
    $('alertEmailCheck').checked = true;
    $('alertPushCheck').checked = true;
    showToast('Article alert created!');
    await loadNotificationsCenter();
  } catch (err) {
    showToast(err.message || 'Could not create alert.');
  }
}

// =========================================================
// Newsletter Studio (Creation, Scheduling & Analytics)
// =========================================================
async function loadNewslettersStudio() {
  if (!getToken()) return;
  try {
    const [nlRes, subRes] = await Promise.all([
      fetch(`${API_ROOT}/newsletters/`, { headers: authHeaders() }),
      fetch(`${API_ROOT}/newsletters/subscribers/list`, { headers: authHeaders() }),
    ]);
    if (nlRes.ok) newslettersList = await nlRes.json();
    if (subRes.ok) subscribersList = await subRes.json();
    renderNewslettersSection();
  } catch (err) {
    console.error(err);
    showToast('Could not load newsletters.');
  }
}

function renderNewslettersSection() {
  const blogSelect = $('nlLoadBlogSelect');
  if (blogSelect) {
    blogSelect.innerHTML = [
      `<option value="">Insert from story…</option>`,
      ...blogs.map(b => `<option value="${b.id}">${escapeHTML(b.title)}</option>`),
    ].join('');
  }

  const sent = newslettersList.filter(n => n.status === 'sent');
  const totalDelivered = sent.reduce((s, n) => s + (n.analytics?.delivered || 0), 0);
  const avgOpen = sent.length ? Math.round(sent.reduce((s, n) => s + (n.analytics?.open_rate || 0), 0) / sent.length) : 0;
  const avgClick = sent.length ? Math.round(sent.reduce((s, n) => s + (n.analytics?.click_rate || 0), 0) / sent.length) : 0;

  if ($('nlStatSent')) $('nlStatSent').textContent = sent.length;
  if ($('nlStatDelivered')) $('nlStatDelivered').textContent = totalDelivered;
  if ($('nlStatOpenRate')) $('nlStatOpenRate').textContent = `${avgOpen}%`;
  if ($('nlStatClickRate')) $('nlStatClickRate').textContent = `${avgClick}%`;

  if ($('subscribersList')) {
    $('subscribersList').innerHTML = subscribersList.length
      ? subscribersList.map(s => `
        <div class="alert-rule-row">
          <div>
            <strong>${escapeHTML(s.name || s.email)}</strong>
            ${s.name ? `<span class="comment-date"> · ${escapeHTML(s.email)}</span>` : ''}
          </div>
          <button type="button" class="mod-action-btn spam" data-del-sub="${s.id}">Remove</button>
        </div>
      `).join('')
      : `<div class="mod-empty">No subscribers yet. Add one above (or sends fall back to your own email for testing).</div>`;
  }

  if ($('nlListCountLabel')) {
    $('nlListCountLabel').textContent = `${newslettersList.length} ${newslettersList.length === 1 ? 'newsletter' : 'newsletters'}`;
  }

  if ($('newslettersList')) {
    $('newslettersList').innerHTML = newslettersList.length
      ? newslettersList.map(n => {
        const a = n.analytics || {};
        const badgeCls = n.status === 'sent' ? 'approved' : n.status === 'scheduled' ? 'pending' : 'hidden-status';
        const schedText = n.scheduled_for ? ` · Scheduled ${formatDate(n.scheduled_for.endsWith('Z') ? n.scheduled_for : `${n.scheduled_for}Z`)}` : '';
        const sentText = n.sent_at ? ` · Sent ${formatDate(n.sent_at.endsWith('Z') ? n.sent_at : `${n.sent_at}Z`)}` : '';
        return `
          <div class="mod-card">
            <div class="mod-card-head">
              <div class="story-meta-badges">
                <span class="spam-badge ${badgeCls}">${escapeHTML(n.status)}</span>
                <span class="mod-card-title">${escapeHTML(n.subject)}</span>
              </div>
              <span class="comment-date">${escapeHTML(n.audience)}${schedText}${sentText}</span>
            </div>
            ${n.preheader ? `<p class="mod-card-body" style="font-style:italic;">${escapeHTML(n.preheader)}</p>` : ''}
            <div class="nl-metrics-bar">
              <div class="nl-metric"><span>Delivered</span><strong>${a.delivered || 0}/${a.total_recipients || 0}</strong></div>
              <div class="nl-metric"><span>Failed</span><strong>${a.failed || 0}</strong></div>
              <div class="nl-metric"><span>Open rate</span><strong>${a.open_rate || 0}%</strong></div>
              <div class="nl-metric"><span>Click rate</span><strong>${a.click_rate || 0}%</strong></div>
            </div>
            <div class="mod-card-actions">
              <button type="button" class="mod-action-btn" data-nl-analytics="${n.id}">Analytics</button>
              <button type="button" class="mod-action-btn approve" data-nl-send="${n.id}">${n.status === 'sent' ? 'Resend' : 'Send now'}</button>
              <button type="button" class="mod-action-btn spam" data-nl-delete="${n.id}">Delete</button>
            </div>
          </div>
        `;
      }).join('')
      : `<div class="mod-empty">No newsletters yet. Compose your first edition above!</div>`;
  }
}

async function submitNewsletter({ sendNow = false, schedule = false }) {
  const subject = $('nlSubject').value.trim();
  const content = $('nlContent').value.trim();
  if (!subject || !content) {
    showToast('Subject and content are required.');
    return;
  }
  const schedVal = $('nlScheduleAt').value;
  if (schedule && !schedVal) {
    showToast('Pick a date & time to schedule.');
    return;
  }
  const payload = {
    subject,
    preheader: $('nlPreheader').value.trim(),
    content,
    audience: $('nlAudience').value,
    custom_recipients: $('nlCustomEmails').value.trim(),
    scheduled_for: schedVal ? new Date(schedVal).toISOString() : null,
    send_now: sendNow,
  };
  try {
    const res = await fetch(`${API_ROOT}/newsletters/`, {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.detail || 'Could not save newsletter');
    }
    const created = await res.json();
    $('newsletterForm').reset();
    $('nlCustomEmailsWrap')?.classList.add('hidden');
    if (sendNow) {
      const a = created.analytics || {};
      showToast(`Sent! ${a.delivered || 0} delivered, ${a.failed || 0} failed.`);
    } else if (schedule) {
      showToast('Newsletter scheduled!');
    } else {
      showToast('Newsletter saved as draft.');
    }
    await Promise.all([loadNewslettersStudio(), loadNotifications()]);
  } catch (err) {
    showToast(err.message || 'Could not save newsletter.');
  }
}

async function openNewsletterAnalytics(newsletterId) {
  try {
    const res = await fetch(`${API_ROOT}/newsletters/${newsletterId}/analytics`, { headers: authHeaders() });
    if (!res.ok) throw new Error('Could not load analytics');
    const data = await res.json();
    const nl = data.newsletter;
    const a = nl.analytics || {};
    $('nlAnalyticsTitle').textContent = nl.subject;
    $('nlAnalyticsBody').innerHTML = `
      <div class="nl-metrics-bar" style="margin-bottom:14px;">
        <div class="nl-metric"><span>Recipients</span><strong>${a.total_recipients || 0}</strong></div>
        <div class="nl-metric"><span>Delivered</span><strong>${a.delivered || 0}</strong></div>
        <div class="nl-metric"><span>Opens (${a.open_rate || 0}%)</span><strong>${a.opens || 0}</strong></div>
        <div class="nl-metric"><span>Clicks (${a.click_rate || 0}%)</span><strong>${a.clicks || 0}</strong></div>
      </div>
      <div class="mod-list">
        ${data.deliveries.length ? data.deliveries.map(d => `
          <div class="alert-rule-row">
            <div>
              <strong>${escapeHTML(d.recipient_email)}</strong>
              <span class="spam-badge ${d.status === 'sent' ? 'approved' : 'spam'}">${escapeHTML(d.status)}</span>
              <div class="comment-date">Opens: ${d.open_count} · Clicks: ${d.click_count}${d.error_message ? ` · Error: ${escapeHTML(d.error_message)}` : ''}</div>
            </div>
            <div style="display:flex;gap:6px;">
              <button type="button" class="mod-action-btn" data-track-open="${nl.id}" data-track-email="${escapeHTML(d.recipient_email)}">Track open</button>
              <button type="button" class="mod-action-btn" data-track-click="${nl.id}" data-track-email="${escapeHTML(d.recipient_email)}">Track click</button>
            </div>
          </div>
        `).join('') : `<div class="mod-empty">No deliveries yet. Send this newsletter to collect analytics.</div>`}
      </div>
    `;
    $('newsletterAnalyticsModal')?.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  } catch (err) {
    console.error(err);
    showToast('Could not load analytics.');
  }
}

function closeNewsletterAnalyticsModal() {
  $('newsletterAnalyticsModal')?.classList.add('hidden');
  document.body.style.overflow = '';
}

function toggleAiChat() {
  if (!getToken()) {
    openAuthModal();
    return;
  }
  const panel = $('aiChatPanel');
  if (!panel) return;
  panel.classList.toggle('hidden');
  if (!panel.classList.contains('hidden')) {
    setTimeout(() => $('aiChatInput')?.focus(), 60);
  }
}

function appendAiMessage(role, text, createdBlog = null) {
  const container = $('aiChatMessages');
  if (!container) return null;
  const el = document.createElement('div');
  el.className = `ai-msg ${role}`;
  el.innerHTML = `<p>${escapeHTML(text)}</p>`;

  if (createdBlog) {
    const card = document.createElement('div');
    card.className = 'ai-created-card';
    card.innerHTML = `
      <strong>${escapeHTML(createdBlog.title)}</strong>
      <span class="ai-created-meta">${escapeHTML(createdBlog.category)} · ${createdBlog.status === 'published' ? 'Published' : 'Draft'}</span>
      <div class="ai-created-actions">
        <button type="button" class="mod-action-btn approve" data-ai-read-blog="${createdBlog.id}">Read</button>
        <button type="button" class="mod-action-btn" data-ai-edit-blog="${createdBlog.id}">Edit</button>
      </div>
    `;
    el.appendChild(card);
  }

  container.appendChild(el);
  container.scrollTop = container.scrollHeight;
  return el;
}

async function sendAiMessage(rawMessage) {
  const message = (rawMessage || '').trim();
  if (!message) return;
  if (!getToken()) {
    openAuthModal();
    return;
  }

  appendAiMessage('user', message);
  const input = $('aiChatInput');
  const sendBtn = $('aiSendBtn');
  if (input) input.value = '';
  if (sendBtn) sendBtn.disabled = true;

  const thinkingEl = appendAiMessage('bot', 'Thinking & writing…');

  try {
    const res = await fetch(`${API_ROOT}/chat/`, {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ message }),
    });
    if (res.status === 401) {
      thinkingEl?.remove();
      handleUnauthorized();
      return;
    }
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.detail || 'Assistant error');
    }
    const data = await res.json();
    thinkingEl?.remove();

    let created = null;
    if (data.action === 'blog_created' && data.blog) {
      created = normalizeBlog(data.blog);
      blogs.unshift(created);
      if (currentView === 'community' || currentView === 'feed') {
        communityBlogs.unshift(created);
      }
      render();
      showToast(`AI created “${created.title}”!`);
    }

    appendAiMessage('bot', data.reply, created);
  } catch (err) {
    console.error(err);
    thinkingEl?.remove();
    appendAiMessage('bot', `Sorry, I couldn’t complete that (${err.message || 'check backend'}).`);
  } finally {
    if (sendBtn) sendBtn.disabled = false;
  }
}

function handleAiChatSubmit(event) {
  event.preventDefault();
  sendAiMessage($('aiChatInput')?.value || '');
}

function openMobileDrawer() {
  $('appSidebar')?.classList.add('drawer-open');
  $('sidebarBackdrop')?.classList.remove('hidden');
  $('mobileMenuBtn')?.setAttribute('aria-expanded', 'true');
  document.body.style.overflow = 'hidden';
}

function closeMobileDrawer() {
  $('appSidebar')?.classList.remove('drawer-open');
  $('sidebarBackdrop')?.classList.add('hidden');
  $('mobileMenuBtn')?.setAttribute('aria-expanded', 'false');
  if (
    $('editorModal')?.classList.contains('hidden') &&
    $('readerModal')?.classList.contains('hidden') &&
    $('settingsModal')?.classList.contains('hidden') &&
    $('profileModal')?.classList.contains('hidden') &&
    $('categoryModal')?.classList.contains('hidden')
  ) {
    document.body.style.overflow = '';
  }
}

function setView(view) {
  currentView = view;
  const titles = {
    all: 'All stories',
    published: 'Published',
    drafts: 'Drafts',
    scheduled: 'Scheduled',
    feed: 'Feed',
    community: 'Community reader',
    bookmarks: 'Bookmarks',
    likes: 'Liked stories',
    profile: 'My profile',
    members: 'Members',
    messages: 'Messages',
    notifications: 'Notifications',
    newsletters: 'Newsletters',
    moderation: 'Moderation',
    spam: 'Spam filter',
  };
  $('pageTitle').innerHTML = `${titles[view] || 'All stories'}<span class="heading-period">.</span>`;
  $('breadcrumbTitle').textContent = titles[view] || 'All stories';
  document.querySelectorAll('.nav-item').forEach(btn => btn.classList.toggle('active', btn.dataset.view === view));
  const activeItem = document.querySelector(`.nav-item[data-view="${view}"]`);
  const parentGroup = activeItem?.closest('.nav-group');
  if (parentGroup) {
    parentGroup.classList.add('open');
    parentGroup.querySelector('.nav-group-toggle')?.setAttribute('aria-expanded', 'true');
  }
  document.querySelectorAll('#mobileBottomNav .mob-nav-btn[data-mob-view]').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.mobView === view);
  });
  closeMobileDrawer();
  if (view === 'moderation') {
    loadModerationQueue();
  } else if (view === 'community' || view === 'feed') {
    loadCommunityFeed();
  } else if (view === 'bookmarks') {
    loadBookmarks().then(render);
  } else if (view === 'likes') {
    loadLikedBlogs().then(render);
  } else if (view === 'profile') {
    loadMyProfileAndWriters();
  } else if (view === 'members') {
    loadWritersQuietly().then(renderMembersDirectory);
  } else if (view === 'messages') {
    loadDmConversations();
  } else if (view === 'notifications') {
    loadNotificationsCenter();
  } else if (view === 'newsletters') {
    loadNewslettersStudio();
  }
  render();
}

function renderPhotoGallery(images = []) {
  if (!Array.isArray(images) || images.length === 0) return '';
  const cls = images.length === 1 ? 'count-1' : images.length === 2 ? 'count-2' : 'count-many';
  return `<div class="post-gallery-grid ${cls}">
    ${images.map((url, idx) => `
      <div class="post-gallery-tile" data-lightbox-src="${escapeHTML(url)}">
        <img src="${escapeHTML(url)}" alt="Blog photo ${idx + 1}" loading="lazy">
      </div>
    `).join('')}
  </div>`;
}

function openLightbox(src) {
  if (!src) return;
  $('lightboxImg').src = src;
  $('imageLightbox')?.classList.remove('hidden');
}

function closeLightbox() {
  $('imageLightbox')?.classList.add('hidden');
  $('lightboxImg')?.removeAttribute('src');
}

function formatDateTimeLocal(dateObj) {
  const pad = n => String(n).padStart(2, '0');
  return `${dateObj.getFullYear()}-${pad(dateObj.getMonth() + 1)}-${pad(dateObj.getDate())}T${pad(dateObj.getHours())}:${pad(dateObj.getMinutes())}`;
}

function toggleSchedulePicker() {
  const isScheduled = $('blogStatus')?.value === 'scheduled';
  $('schedulePickerWrap')?.classList.toggle('hidden', !isScheduled);
  if (isScheduled && !$('blogScheduledAt')?.value) {
    const inOneHour = new Date(Date.now() + 60 * 60 * 1000);
    if ($('blogScheduledAt')) $('blogScheduledAt').value = formatDateTimeLocal(inOneHour);
  }
}

async function checkHashSlugRoute() {
  const hash = window.location.hash || '';
  const match = hash.match(/^#\/([^/]+)\/(\d+)$/);
  if (!match || !getToken()) return;
  const [, username, blogId] = match;
  try {
    const res = await fetch(`${API_BASE}/slug/${encodeURIComponent(username)}/${blogId}`, {
      headers: authHeaders(),
    });
    if (!res.ok) return;
    const data = normalizeBlog(await res.json());
    if (!findBlogById(data.id)) {
      communityBlogs.push(data);
    }
    openReader(data.id);
  } catch (err) {
    console.error('Slug route error:', err);
  }
}

function renderEditorImagesPreview() {
  const grid = $('blogImagesPreviewGrid');
  if (!grid) return;
  grid.classList.toggle('hidden', editorImages.length === 0);
  $('imagesReorderHint')?.classList.toggle('hidden', editorImages.length < 2);
  grid.innerHTML = editorImages.map((url, idx) => `
    <div class="upload-thumb-item" draggable="true" data-drag-idx="${idx}">
      <img src="${escapeHTML(url)}" alt="Uploaded photo ${idx + 1}">
      <button type="button" class="upload-thumb-remove" data-remove-editor-img="${idx}" aria-label="Remove photo">×</button>
    </div>
  `).join('');
}

async function uploadImageFilesList(filesArray) {
  const files = Array.from(filesArray || []);
  if (!files.length) return;
  if (editorImages.length + files.length > 10) {
    showToast('You can add up to 10 photos per blog.');
    return;
  }

  const formData = new FormData();
  for (const file of files) {
    if (!file.type.startsWith('image/')) {
      showToast(`Skipped non-image file: ${file.name}`);
      continue;
    }
    if (file.size > 5 * 1024 * 1024) {
      showToast(`Skipped ${file.name} (max 5 MB per image).`);
      continue;
    }
    formData.append('files', file);
  }

  if (!formData.has('files')) return;

  try {
    showToast('Uploading photos…');
    const res = await fetch(`${API_BASE}/upload-images`, {
      method: 'POST',
      headers: authHeaders(),
      body: formData,
    });
    if (res.status === 401) {
      handleUnauthorized();
      return;
    }
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.detail || 'Upload failed');
    }
    const data = await res.json();
    editorImages = [...editorImages, ...(data.urls || [])];
    renderEditorImagesPreview();
    showToast(`Added ${(data.urls || []).length} photo(s)!`);
  } catch (err) {
    console.error(err);
    showToast(err.message || 'Could not upload photos.');
  }
}

async function handleBlogImagesUpload(event) {
  await uploadImageFilesList(event.target.files);
  event.target.value = '';
}

function setEditorCover(url = '') {
  const clean = (url || '').trim();
  if ($('blogCoverImage')) $('blogCoverImage').value = clean;
  if ($('coverPreviewImg') && $('coverPreviewWrap')) {
    $('coverPreviewImg').src = clean;
    $('coverPreviewWrap').classList.toggle('hidden', !clean);
  }
  $('removeCoverBtn')?.classList.toggle('hidden', !clean);
  document.querySelectorAll('#defaultCoversRow .default-cover-thumb').forEach(btn => {
    btn.classList.toggle('selected', Boolean(clean) && btn.dataset.coverUrl === clean);
  });
}

async function handleCoverUpload(event) {
  const file = event.target.files?.[0];
  if (!file) return;
  if (!file.type.startsWith('image/')) {
    showToast('Please select an image file (JPG, PNG, WebP, GIF, or SVG).');
    event.target.value = '';
    return;
  }
  if (file.size > 5 * 1024 * 1024) {
    showToast('Image is too large. Please choose one under 5 MB.');
    event.target.value = '';
    return;
  }

  const formData = new FormData();
  formData.append('file', file);
  try {
    showToast('Uploading cover image…');
    const res = await fetch(`${API_BASE}/upload-cover`, {
      method: 'POST',
      headers: authHeaders(),
      body: formData,
    });
    if (res.status === 401) {
      handleUnauthorized();
      return;
    }
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.detail || 'Upload failed');
    }
    const data = await res.json();
    setEditorCover(data.url);
    showToast('Cover image uploaded!');
  } catch (err) {
    console.error(err);
    showToast(err.message || 'Could not upload cover image.');
  } finally {
    event.target.value = '';
  }
}

function openEditor(blog = null, prefill = null) {
  closeMobileDrawer();
  $('blogForm').reset();
  $('blogId').value = blog?.id || '';
  $('blogTitle').value = blog?.title || prefill?.title || '';
  syncDynamicTopics();
  const prefs = getPrefs();
  $('blogCategory').value = blog?.category || prefill?.category || prefs.defaultCategory;
  $('blogStatus').value = blog?.status || prefs.defaultStatus;
  if ($('blogScheduledAt')) {
    $('blogScheduledAt').value = blog?.scheduled_at ? formatDateTimeLocal(new Date(blog.scheduled_at)) : '';
  }
  toggleSchedulePicker();
  $('blogExcerpt').value = blog?.excerpt || '';
  $('blogContent').value = blog?.content || '';
  setEditorCover(blog?.cover_image || '');
  editorImages = Array.isArray(blog?.images) ? [...blog.images] : [];
  renderEditorImagesPreview();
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
  const selectedStatus = $('blogStatus').value;
  const schedInput = $('blogScheduledAt')?.value;
  if (selectedStatus === 'scheduled' && !schedInput) {
    showToast('Please choose a publish date & time to schedule this story.');
    return;
  }
  const payload = {
    title: $('blogTitle').value.trim(),
    category: $('blogCategory').value.trim() || 'General',
    status: selectedStatus,
    scheduled_at: selectedStatus === 'scheduled' && schedInput ? new Date(schedInput).toISOString() : null,
    excerpt: $('blogExcerpt').value.trim(),
    content: $('blogContent').value.trim(),
    cover_image: ($('blogCoverImage')?.value || '').trim(),
    images: [...editorImages],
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
      showToast(
        saved.moderation_status === 'spam'
          ? 'Story updated — flagged as spam by filter.'
          : saved.moderation_status === 'pending'
            ? 'Story updated — sent to moderation queue.'
            : 'Your story has been updated.'
      );
    } else {
      blogs.unshift(saved);
      showToast(
        saved.moderation_status === 'spam'
          ? 'Story saved and moved to Spam filter.'
          : saved.moderation_status === 'pending'
            ? 'Story saved — flagged for moderation review.'
            : 'Your new story has been saved.'
      );
    }

    await loadModerationQueue();
    closeEditor();
    setView(currentView);
  } catch (error) {
    console.error(error);
    showToast('Error saving story. Check your backend server.');
  }
}

async function requestBlogTranslation(blog, targetLang) {
  const key = `${blog.id}:${targetLang}`;
  if (translationCache.has(key)) return translationCache.get(key);

  const res = await fetch(`${API_BASE}/translate`, {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      title: blog.title || '',
      excerpt: blog.excerpt || '',
      content: blog.content || '',
      target_lang: targetLang,
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || 'Translation failed');
  }
  const data = await res.json();
  translationCache.set(key, data);
  return data;
}

async function handleReaderTranslate(targetLang) {
  if (!activeReaderBlog) return;
  if (!targetLang) {
    $('readerTitle').textContent = activeReaderBlog.title;
    $('readerExcerpt').textContent = activeReaderBlog.excerpt || '';
    $('readerExcerpt').classList.toggle('hidden', !activeReaderBlog.excerpt);
    $('readerContent').textContent = activeReaderBlog.content || '';
    return;
  }
  try {
    showToast('Translating story…');
    const tr = await requestBlogTranslation(activeReaderBlog, targetLang);
    $('readerTitle').textContent = tr.title || activeReaderBlog.title;
    $('readerExcerpt').textContent = tr.excerpt || '';
    $('readerExcerpt').classList.toggle('hidden', !tr.excerpt);
    $('readerContent').textContent = tr.content || activeReaderBlog.content;
    showToast(`Translated to ${tr.language_name}!`);
  } catch (err) {
    showToast(err.message || 'Could not translate story.');
  }
}

async function handleStreamTranslate(targetLang) {
  const listEl = $('storyStreamList');
  if (!listEl || !streamOrderedIds.length) return;
  const h = listEl.clientHeight || 1;
  const idx = Math.min(streamOrderedIds.length - 1, Math.max(0, Math.round(listEl.scrollTop / h)));
  const blog = findBlogById(streamOrderedIds[idx]);
  if (!blog) return;
  const article = listEl.querySelector(`.stream-story-article[data-stream-id="${blog.id}"]`);
  if (!article) return;

  const titleEl = article.querySelector('.stream-story-title');
  const excerptEl = article.querySelector('.stream-story-excerpt');
  const contentEl = article.querySelector('.stream-story-content');

  if (!targetLang) {
    if (titleEl) titleEl.textContent = blog.title;
    if (excerptEl) excerptEl.textContent = blog.excerpt || '';
    if (contentEl) contentEl.textContent = blog.content || '';
    return;
  }

  try {
    showToast('Translating story…');
    const tr = await requestBlogTranslation(blog, targetLang);
    if (titleEl) titleEl.textContent = tr.title || blog.title;
    if (excerptEl) excerptEl.textContent = tr.excerpt || '';
    if (contentEl) contentEl.textContent = tr.content || blog.content;
    showToast(`Translated to ${tr.language_name}!`);
  } catch (err) {
    showToast(err.message || 'Could not translate story.');
  }
}

function updateReaderEngagement() {
  if (!activeReaderBlog) return;
  const isOwner = currentUser && Number(activeReaderBlog.owner_id) === Number(currentUser.id);
  const likeBtn = $('readerLikeBtn');
  if (likeBtn) {
    likeBtn.classList.toggle('active-like', Boolean(activeReaderBlog.is_liked));
    likeBtn.querySelector('.engage-icon').textContent = activeReaderBlog.is_liked ? '♥' : '♡';
    $('readerLikeCount').textContent = activeReaderBlog.likes_count || 0;
  }
  const likedByBtn = $('readerLikedByBtn');
  if (likedByBtn) {
    const cnt = activeReaderBlog.likes_count || 0;
    likedByBtn.classList.toggle('hidden', cnt <= 0);
    likedByBtn.textContent = cnt === 1 ? '1 like · View' : `${cnt} likes · View`;
  }
  const bmBtn = $('readerBookmarkBtn');
  if (bmBtn) {
    bmBtn.classList.toggle('active-bookmark', Boolean(activeReaderBlog.is_bookmarked));
    $('readerBookmarkLabel').textContent = activeReaderBlog.is_bookmarked ? 'Saved' : 'Save';
  }
  const followBtn = $('readerFollowBtn');
  if (followBtn) {
    followBtn.classList.toggle('hidden', Boolean(isOwner));
    followBtn.classList.toggle('approve', Boolean(activeReaderBlog.is_following_author));
    followBtn.textContent = activeReaderBlog.is_following_author ? 'Following' : 'Follow';
  }
  const subBtn = $('readerSubscribeBtn');
  if (subBtn) {
    subBtn.classList.toggle('hidden', Boolean(isOwner));
    subBtn.classList.toggle('approve', Boolean(activeReaderBlog.is_subscribed_to_author));
    subBtn.textContent = activeReaderBlog.is_subscribed_to_author ? 'Subscribed ✓' : 'Subscribe';
  }
  $('readerReportBtn')?.classList.toggle('hidden', Boolean(isOwner));
  $('readerOwnerActions')?.classList.toggle('hidden', !isOwner);
}

function openReader(id) {
  const blog = findBlogById(id);
  if (!blog) return;
  activeReaderId = String(id);
  activeReaderBlog = blog;
  activeReplyParentId = null;
  activeEditCommentId = null;
  $('readerCategory').textContent = blog.category.toUpperCase();
  if ($('readerCoverWrap') && $('readerCoverImg')) {
    const hasCover = Boolean(blog.cover_image);
    $('readerCoverWrap').classList.toggle('hidden', !hasCover);
    if (hasCover) $('readerCoverImg').src = blog.cover_image;
    else $('readerCoverImg').removeAttribute('src');
  }
  $('readerTitle').textContent = blog.title;
  const authorName = blog.author_username || currentUser?.username || 'author';
  if ($('readerAuthorAvatar')) $('readerAuthorAvatar').textContent = authorName[0].toUpperCase();
  if ($('readerAuthorName')) $('readerAuthorName').textContent = `@${authorName}`;
  const statusLabel = blog.status === 'published'
    ? 'Published'
    : blog.status === 'scheduled' && blog.scheduled_at
      ? `Scheduled for ${new Date(blog.scheduled_at).toLocaleString()}`
      : 'Draft';
  $('readerMeta').textContent = `${statusLabel} · Posted ${formatDate(blog.createdAt)}`;
  $('readerExcerpt').textContent = blog.excerpt;
  $('readerExcerpt').classList.toggle('hidden', !blog.excerpt);
  $('readerContent').textContent = blog.content;
  if ($('readerTranslateSelect')) $('readerTranslateSelect').value = '';
  if ($('readerGallery')) {
    const html = renderPhotoGallery(blog.images || []);
    $('readerGallery').innerHTML = html;
    $('readerGallery').classList.toggle('hidden', !html);
  }
  if ($('commentInput')) $('commentInput').value = '';
  updateReaderEngagement();
  $('readerModal').classList.remove('hidden');
  document.body.style.overflow = 'hidden';
  loadComments(activeReaderId);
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
  $('wordCount').textContent = `${words} ${words === 1 ? 'word' : 'words'}`;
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

  // Mobile drawer & bottom app navigation
  $('mobileMenuBtn')?.addEventListener('click', openMobileDrawer);
  $('closeSidebarBtn')?.addEventListener('click', closeMobileDrawer);
  $('sidebarBackdrop')?.addEventListener('click', closeMobileDrawer);
  $('mobileNewBlogBtn')?.addEventListener('click', () => openEditor());
  $('mobileBottomNav')?.addEventListener('click', event => {
    const btn = event.target.closest('button[data-mob-view]');
    if (!btn) return;
    setView(btn.dataset.mobView);
  });

  // Global topbar search (users & blogs + ⌘K shortcut)
  $('globalSearchInput')?.addEventListener('input', event => {
    clearTimeout(globalSearchTimer);
    const val = event.target.value;
    globalSearchTimer = setTimeout(() => runGlobalSearch(val), 180);
  });
  $('globalSearchInput')?.addEventListener('focus', event => {
    if (event.target.value.trim()) runGlobalSearch(event.target.value);
  });
  $('globalSearchDropdown')?.addEventListener('mousedown', event => {
    const userBtn = event.target.closest('[data-gsearch-user]');
    if (userBtn) {
      event.preventDefault();
      $('globalSearchDropdown')?.classList.add('hidden');
      openAuthorProfileModal(userBtn.dataset.gsearchUser);
      return;
    }
    const blogBtn = event.target.closest('[data-gsearch-blog]');
    if (blogBtn) {
      event.preventDefault();
      $('globalSearchDropdown')?.classList.add('hidden');
      openStoryStream(blogBtn.dataset.gsearchBlog);
    }
  });
  document.addEventListener('click', event => {
    if (!event.target.closest('#globalSearchWrap')) {
      $('globalSearchDropdown')?.classList.add('hidden');
    }
  });
  document.addEventListener('keydown', event => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      $('globalSearchInput')?.focus();
    }
  });

  // Members directory, Direct Messages & @Mention events
  $('membersSearchInput')?.addEventListener('input', renderMembersDirectory);
  $('membersDirectoryGrid')?.addEventListener('click', async event => {
    const profEl = event.target.closest('[data-open-profile]');
    if (profEl) {
      openAuthorProfileModal(profEl.dataset.openProfile);
      return;
    }
    const followBtn = event.target.closest('[data-member-follow]');
    if (followBtn) {
      await toggleFollowUser(Number(followBtn.dataset.memberFollow));
      await loadWritersQuietly();
      renderMembersDirectory();
      return;
    }
    const subBtn = event.target.closest('[data-member-sub]');
    if (subBtn) {
      await toggleSubscribeNewsletter(Number(subBtn.dataset.memberSub));
      await loadWritersQuietly();
      renderMembersDirectory();
      return;
    }
    const dmBtn = event.target.closest('[data-member-dm]');
    if (dmBtn) {
      const uid = Number(dmBtn.dataset.memberDm);
      setView('messages');
      await loadDmConversations(uid);
    }
  });
  $('dmConversationsList')?.addEventListener('click', event => {
    const item = event.target.closest('[data-dm-user-id]');
    if (!item) return;
    const conv = dmConversations.find(c => Number(c.user.id) === Number(item.dataset.dmUserId));
    if (conv) openDmThread(conv.user);
  });
  $('dmChatHeader')?.addEventListener('click', event => {
    const profEl = event.target.closest('[data-open-profile]');
    if (profEl) openAuthorProfileModal(profEl.dataset.openProfile);
  });
  $('dmComposerForm')?.addEventListener('submit', handleSendDm);
  $('commentInput')?.addEventListener('input', event => updateMentionDropdown(event.target));
  $('commentInput')?.addEventListener('blur', () => {
    setTimeout(() => $('mentionDropdown')?.classList.add('hidden'), 180);
  });
  $('mentionDropdown')?.addEventListener('mousedown', event => {
    const opt = event.target.closest('[data-insert-mention]');
    if (!opt) return;
    event.preventDefault();
    insertMentionIntoComment(opt.dataset.insertMention);
  });

  // Notifications, Article Alerts & Newsletter Studio events
  $('enablePushBtn')?.addEventListener('click', requestBrowserPushPermission);
  $('testNotifBtn')?.addEventListener('click', handleSendTestNotification);
  $('markAllReadBtn')?.addEventListener('click', async () => {
    await fetch(`${API_ROOT}/notifications/read-all`, { method: 'PATCH', headers: authHeaders() });
    showToast('All notifications marked as read.');
    await loadNotificationsCenter();
  });
  $('notifPrefsForm')?.addEventListener('submit', saveNotificationPrefs);
  $('articleAlertForm')?.addEventListener('submit', handleCreateArticleAlert);
  $('articleAlertsList')?.addEventListener('click', async event => {
    const toggleBtn = event.target.closest('[data-toggle-alert]');
    if (toggleBtn) {
      await fetch(`${API_ROOT}/notifications/alerts/${toggleBtn.dataset.toggleAlert}/toggle`, { method: 'PATCH', headers: authHeaders() });
      await loadNotificationsCenter();
      return;
    }
    const delBtn = event.target.closest('[data-delete-alert]');
    if (delBtn) {
      await fetch(`${API_ROOT}/notifications/alerts/${delBtn.dataset.deleteAlert}`, { method: 'DELETE', headers: authHeaders() });
      showToast('Alert deleted.');
      await loadNotificationsCenter();
    }
  });
  $('notificationsList')?.addEventListener('click', async event => {
    const openBtn = event.target.closest('[data-notif-open-blog]');
    if (openBtn) {
      openReader(openBtn.dataset.notifOpenBlog);
      return;
    }
    const readBtn = event.target.closest('[data-notif-read]');
    if (readBtn) {
      await fetch(`${API_ROOT}/notifications/${readBtn.dataset.notifRead}/read`, { method: 'PATCH', headers: authHeaders() });
      await loadNotificationsCenter();
      return;
    }
    const delBtn = event.target.closest('[data-notif-del]');
    if (delBtn) {
      await fetch(`${API_ROOT}/notifications/${delBtn.dataset.notifDel}`, { method: 'DELETE', headers: authHeaders() });
      await loadNotificationsCenter();
    }
  });

  $('nlAudience')?.addEventListener('change', () => {
    $('nlCustomEmailsWrap')?.classList.toggle('hidden', $('nlAudience').value !== 'custom');
  });
  $('nlLoadBlogSelect')?.addEventListener('change', event => {
    const id = event.target.value;
    if (!id) return;
    const b = blogs.find(x => x.id === String(id));
    if (b) {
      $('nlSubject').value = b.title;
      $('nlPreheader').value = b.excerpt || '';
      $('nlContent').value = b.content;
      showToast(`Loaded “${b.title}” into composer.`);
    }
    event.target.value = '';
  });
  $('newsletterForm')?.addEventListener('submit', event => {
    event.preventDefault();
    submitNewsletter({ sendNow: true });
  });
  $('nlSaveDraftBtn')?.addEventListener('click', () => submitNewsletter({ sendNow: false, schedule: false }));
  $('nlScheduleBtn')?.addEventListener('click', () => submitNewsletter({ sendNow: false, schedule: true }));
  $('dispatchDueBtn')?.addEventListener('click', async () => {
    const res = await fetch(`${API_ROOT}/newsletters/dispatch-due`, { method: 'POST', headers: authHeaders() });
    if (res.ok) {
      const data = await res.json();
      showToast(`Dispatched ${data.dispatched_count} scheduled newsletter(s).`);
      await Promise.all([loadNewslettersStudio(), loadNotifications()]);
    }
  });
  $('subscriberForm')?.addEventListener('submit', async event => {
    event.preventDefault();
    const res = await fetch(`${API_ROOT}/newsletters/subscribers`, {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        email: $('subEmailInput').value.trim(),
        name: $('subNameInput').value.trim(),
      }),
    });
    if (res.ok) {
      $('subscriberForm').reset();
      showToast('Subscriber added!');
      await loadNewslettersStudio();
    } else {
      showToast('Could not add subscriber.');
    }
  });
  $('subscribersList')?.addEventListener('click', async event => {
    const btn = event.target.closest('[data-del-sub]');
    if (!btn) return;
    await fetch(`${API_ROOT}/newsletters/subscribers/${btn.dataset.delSub}`, { method: 'DELETE', headers: authHeaders() });
    showToast('Subscriber removed.');
    await loadNewslettersStudio();
  });
  $('newslettersList')?.addEventListener('click', async event => {
    const analyticsBtn = event.target.closest('[data-nl-analytics]');
    if (analyticsBtn) {
      openNewsletterAnalytics(analyticsBtn.dataset.nlAnalytics);
      return;
    }
    const sendBtn = event.target.closest('[data-nl-send]');
    if (sendBtn) {
      showToast('Sending newsletter…');
      const res = await fetch(`${API_ROOT}/newsletters/${sendBtn.dataset.nlSend}/send`, { method: 'POST', headers: authHeaders() });
      if (res.ok) {
        const nl = await res.json();
        showToast(`Sent! ${nl.analytics?.delivered || 0} delivered, ${nl.analytics?.failed || 0} failed.`);
        await Promise.all([loadNewslettersStudio(), loadNotifications()]);
      }
      return;
    }
    const delBtn = event.target.closest('[data-nl-delete]');
    if (delBtn) {
      if (!confirm('Delete this newsletter?')) return;
      await fetch(`${API_ROOT}/newsletters/${delBtn.dataset.nlDelete}`, { method: 'DELETE', headers: authHeaders() });
      showToast('Newsletter deleted.');
      await loadNewslettersStudio();
    }
  });
  $('closeNlAnalyticsBtn')?.addEventListener('click', closeNewsletterAnalyticsModal);
  $('newsletterAnalyticsModal')?.addEventListener('click', event => {
    if (event.target === $('newsletterAnalyticsModal')) closeNewsletterAnalyticsModal();
  });
  $('nlAnalyticsBody')?.addEventListener('click', async event => {
    const openBtn = event.target.closest('[data-track-open]');
    if (openBtn) {
      await fetch(`${API_ROOT}/newsletters/${openBtn.dataset.trackOpen}/track/open?email=${encodeURIComponent(openBtn.dataset.trackEmail)}`);
      showToast('Open event tracked!');
      await openNewsletterAnalytics(openBtn.dataset.trackOpen);
      await loadNewslettersStudio();
      return;
    }
    const clickBtn = event.target.closest('[data-track-click]');
    if (clickBtn) {
      await fetch(`${API_ROOT}/newsletters/${clickBtn.dataset.trackClick}/track/click?email=${encodeURIComponent(clickBtn.dataset.trackEmail)}`, { method: 'POST' });
      showToast('Click event tracked!');
      await openNewsletterAnalytics(clickBtn.dataset.trackClick);
      await loadNewslettersStudio();
    }
  });

  // Floating AI Writing Assistant Chatbot
  $('aiChatFab')?.addEventListener('click', toggleAiChat);
  $('closeAiChatBtn')?.addEventListener('click', () => $('aiChatPanel')?.classList.add('hidden'));
  $('aiChatForm')?.addEventListener('submit', handleAiChatSubmit);
  $('aiChatMessages')?.addEventListener('click', event => {
    const promptChip = event.target.closest('[data-ai-prompt]');
    if (promptChip) {
      sendAiMessage(promptChip.dataset.aiPrompt);
      return;
    }
    const readBtn = event.target.closest('[data-ai-read-blog]');
    if (readBtn) {
      $('aiChatPanel')?.classList.add('hidden');
      openReader(readBtn.dataset.aiReadBlog);
      return;
    }
    const editBtn = event.target.closest('[data-ai-edit-blog]');
    if (editBtn) {
      $('aiChatPanel')?.classList.add('hidden');
      editBlog(editBtn.dataset.aiEditBlog);
    }
  });

  document.querySelectorAll('.nav-item').forEach(btn => btn.addEventListener('click', () => setView(btn.dataset.view)));

  // Collapsible sidebar group headings
  document.querySelectorAll('.nav-group-toggle[data-toggle-group]').forEach(toggle => {
    toggle.addEventListener('click', () => {
      const group = toggle.closest('.nav-group');
      if (!group) return;
      const isOpen = group.classList.toggle('open');
      toggle.setAttribute('aria-expanded', String(isOpen));
    });
  });
  $('categoryRow')?.addEventListener('click', event => {
    const btn = event.target.closest('button.chip');
    if (!btn) return;
    currentCategory = btn.dataset.category;
    render();
  });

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
  $('emptyCreateBtn').addEventListener('click', () => {
    if (currentView === 'bookmarks') setView('community');
    else if (currentView === 'likes') setView('feed');
    else openEditor();
  });
  $('closeModalBtn').addEventListener('click', closeEditor);
  $('cancelBtn').addEventListener('click', closeEditor);
  $('blogForm').addEventListener('submit', saveBlog);
  $('blogStatus')?.addEventListener('change', toggleSchedulePicker);
  document.querySelectorAll('.schedule-chip[data-schedule-hours]').forEach(btn => {
    btn.addEventListener('click', () => {
      const hrs = Number(btn.dataset.scheduleHours || 1);
      const targetDate = new Date(Date.now() + hrs * 60 * 60 * 1000);
      if ($('blogScheduledAt')) $('blogScheduledAt').value = formatDateTimeLocal(targetDate);
      showToast(`Scheduled for +${hrs} hour${hrs === 1 ? '' : 's'}.`);
    });
  });

  // Drag & Drop for Post Photos (drop files + click to browse + reorder thumbnails)
  const dropzone = $('blogImagesDropzone');
  if (dropzone) {
    dropzone.addEventListener('click', () => $('blogImagesInput')?.click());
    dropzone.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        $('blogImagesInput')?.click();
      }
    });
    ['dragenter', 'dragover'].forEach(evt => {
      dropzone.addEventListener(evt, e => {
        e.preventDefault();
        dropzone.classList.add('drag-over');
      });
    });
    ['dragleave', 'drop'].forEach(evt => {
      dropzone.addEventListener(evt, e => {
        e.preventDefault();
        dropzone.classList.remove('drag-over');
      });
    });
    dropzone.addEventListener('drop', e => {
      if (e.dataTransfer?.files?.length) {
        uploadImageFilesList(e.dataTransfer.files);
      }
    });
  }

  // Drag & Drop onto Cover Image zone
  const coverZone = $('coverDropzone');
  if (coverZone) {
    ['dragenter', 'dragover'].forEach(evt => {
      coverZone.addEventListener(evt, e => {
        e.preventDefault();
        coverZone.classList.add('drag-over');
      });
    });
    ['dragleave', 'drop'].forEach(evt => {
      coverZone.addEventListener(evt, e => {
        e.preventDefault();
        coverZone.classList.remove('drag-over');
      });
    });
    coverZone.addEventListener('drop', e => {
      const file = e.dataTransfer?.files?.[0];
      if (file) {
        handleCoverUpload({ target: { files: [file], value: '' } });
      }
    });
  }

  // Drag-and-drop thumbnail reordering
  let draggedThumbIdx = null;
  $('blogImagesPreviewGrid')?.addEventListener('dragstart', e => {
    const item = e.target.closest('[data-drag-idx]');
    if (!item) return;
    draggedThumbIdx = Number(item.dataset.dragIdx);
    item.classList.add('dragging');
  });
  $('blogImagesPreviewGrid')?.addEventListener('dragend', e => {
    const item = e.target.closest('[data-drag-idx]');
    item?.classList.remove('dragging');
    document.querySelectorAll('.upload-thumb-item.drag-target').forEach(el => el.classList.remove('drag-target'));
  });
  $('blogImagesPreviewGrid')?.addEventListener('dragover', e => {
    e.preventDefault();
    const item = e.target.closest('[data-drag-idx]');
    document.querySelectorAll('.upload-thumb-item.drag-target').forEach(el => el.classList.remove('drag-target'));
    if (item) item.classList.add('drag-target');
  });
  $('blogImagesPreviewGrid')?.addEventListener('drop', e => {
    e.preventDefault();
    const item = e.target.closest('[data-drag-idx]');
    if (!item || draggedThumbIdx === null) return;
    const dropIdx = Number(item.dataset.dragIdx);
    if (dropIdx !== draggedThumbIdx) {
      const [moved] = editorImages.splice(draggedThumbIdx, 1);
      editorImages.splice(dropIdx, 0, moved);
      renderEditorImagesPreview();
      showToast('Photo order updated.');
    }
    draggedThumbIdx = null;
  });

  // Periodic auto-publish check every 60 seconds for scheduled posts
  setInterval(async () => {
    if (!getToken()) return;
    try {
      const res = await fetch(`${API_BASE}/publish-due`, { method: 'POST', headers: authHeaders() });
      if (res.ok) {
        const data = await res.json();
        if (data.published_count > 0) {
          showToast(`${data.published_count} scheduled stor${data.published_count === 1 ? 'y' : 'ies'} just went live!`);
          await loadBlogs();
        }
      }
    } catch {
      // Silent background poll
    }
  }, 60000);

  // Real-time simultaneous DM sync (every 2.5s while viewing Messages)
  setInterval(pollLiveDmThread, 2500);

  // Real-time Papertrail pop-out notification polling (every 4 seconds)
  setInterval(() => {
    if (getToken()) {
      loadNotifications(true);
      loadDmUnreadCount();
    }
  }, 4000);

  // Check shareable slug URL (#/username/blog_id)
  window.addEventListener('hashchange', checkHashSlugRoute);
  $('defaultCoversRow')?.addEventListener('click', event => {
    const thumb = event.target.closest('button[data-cover-url]');
    if (!thumb) return;
    setEditorCover(thumb.dataset.coverUrl);
  });
  $('coverUploadInput')?.addEventListener('change', handleCoverUpload);
  $('removeCoverBtn')?.addEventListener('click', () => setEditorCover(''));
  $('blogImagesInput')?.addEventListener('change', handleBlogImagesUpload);
  $('blogImagesPreviewGrid')?.addEventListener('click', event => {
    const btn = event.target.closest('button[data-remove-editor-img]');
    if (!btn) return;
    const idx = Number(btn.dataset.removeEditorImg);
    editorImages.splice(idx, 1);
    renderEditorImagesPreview();
  });
  $('readerGallery')?.addEventListener('click', event => {
    const tile = event.target.closest('[data-lightbox-src]');
    if (tile) openLightbox(tile.dataset.lightboxSrc);
  });
  $('closeLightboxBtn')?.addEventListener('click', closeLightbox);
  $('imageLightbox')?.addEventListener('click', event => {
    if (event.target === $('imageLightbox')) closeLightbox();
  });
  $('blogContent').addEventListener('input', updateWordCount);
  $('searchInput').addEventListener('input', render);
  $('spamFilterSelect')?.addEventListener('change', render);
  $('sortSelect').addEventListener('change', render);
  $('communityTabs')?.addEventListener('click', event => {
    const btn = event.target.closest('button[data-feed-scope]');
    if (!btn) return;
    communityFeedScope = btn.dataset.feedScope;
    $('communityTabs').querySelectorAll('.chip').forEach(c => c.classList.toggle('selected', c === btn));
    loadCommunityFeed();
  });

  $('closeReaderBtn').addEventListener('click', closeReader);
  $('readerEditBtn').addEventListener('click', () => editBlog(activeReaderId));
  $('readerDeleteBtn').addEventListener('click', () => deleteBlog(activeReaderId));
  $('readerLikeBtn')?.addEventListener('click', () => activeReaderId && toggleLikeBlog(activeReaderId));
  $('readerReportBtn')?.addEventListener('click', () => activeReaderId && openReportBlogModal(activeReaderId));
  $('closeReportBlogModalBtn')?.addEventListener('click', closeReportBlogModal);
  $('cancelReportBlogBtn')?.addEventListener('click', closeReportBlogModal);
  $('reportBlogForm')?.addEventListener('submit', handleReportBlogSubmit);
  $('reportBlogModal')?.addEventListener('click', event => {
    if (event.target === $('reportBlogModal')) closeReportBlogModal();
  });
  $('readerTranslateSelect')?.addEventListener('change', event => handleReaderTranslate(event.target.value));
  $('streamTranslateSelect')?.addEventListener('change', event => handleStreamTranslate(event.target.value));
  $('readerLikedByBtn')?.addEventListener('click', () => activeReaderId && openLikesModal(activeReaderId));
  $('closeLikesModalBtn')?.addEventListener('click', closeLikesModal);
  $('likesModal')?.addEventListener('click', event => {
    if (event.target === $('likesModal')) closeLikesModal();
  });
  $('likesModalList')?.addEventListener('click', async event => {
    const profEl = event.target.closest('[data-open-profile]');
    if (profEl) {
      closeLikesModal();
      openAuthorProfileModal(profEl.dataset.openProfile);
      return;
    }
    const followBtn = event.target.closest('[data-liker-follow]');
    if (followBtn) {
      await toggleFollowUser(Number(followBtn.dataset.likerFollow));
      followBtn.classList.toggle('approve');
      followBtn.textContent = followBtn.classList.contains('approve') ? 'Following' : 'Follow';
    }
  });
  $('readerBookmarkBtn')?.addEventListener('click', () => activeReaderId && toggleBookmarkBlog(activeReaderId));
  $('readerShareBtn')?.addEventListener('click', () => {
    $('readerShareStrip')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  });
  $('readerShareStrip')?.addEventListener('click', event => {
    const btn = event.target.closest('[data-share-platform]');
    if (btn && activeReaderBlog) shareBlogToPlatform(activeReaderBlog, btn.dataset.sharePlatform);
  });
  $('shareModalGrid')?.addEventListener('click', event => {
    const btn = event.target.closest('[data-share-platform]');
    if (btn && activeShareBlog) shareBlogToPlatform(activeShareBlog, btn.dataset.sharePlatform);
  });
  $('closeShareModalBtn')?.addEventListener('click', closeShareModal);
  $('shareModal')?.addEventListener('click', event => {
    if (event.target === $('shareModal')) closeShareModal();
  });
  $('readerFollowBtn')?.addEventListener('click', () => activeReaderBlog && toggleFollowUser(activeReaderBlog.owner_id));
  $('readerSubscribeBtn')?.addEventListener('click', () => activeReaderBlog && toggleSubscribeNewsletter(activeReaderBlog.owner_id));
  $('readerAuthorBtn')?.addEventListener('click', () => activeReaderBlog && openAuthorProfileModal(activeReaderBlog.author_username));

  function handleStoryGridClick(event) {
    const profileBtn = event.target.closest('[data-open-profile]');
    if (profileBtn) {
      event.stopPropagation();
      openAuthorProfileModal(profileBtn.dataset.openProfile);
      return;
    }
    const button = event.target.closest('button[data-action]');
    if (button) {
      event.stopPropagation();
      const { action, id } = button.dataset;
      if (action === 'read') openReader(id);
      if (action === 'share-blog') openShareModal(id);
      if (action === 'edit') editBlog(id);
      if (action === 'delete') deleteBlog(id);
      if (action === 'approve-blog') moderateBlog(id, 'approved');
      if (action === 'spam-blog') moderateBlog(id, 'spam');
      if (action === 'like-blog') toggleLikeBlog(id);
      if (action === 'bookmark-blog') toggleBookmarkBlog(id);
      return;
    }
    // Clicking anywhere on the blog card opens the Reader modal!
    const card = event.target.closest('[data-open-blog-card]');
    if (card) {
      openReader(card.dataset.openBlogCard);
    }
  }

  $('storiesGrid').addEventListener('click', handleStoryGridClick);
  $('storiesGrid').addEventListener('keydown', event => {
    if (event.key === 'Enter' || event.key === ' ') {
      const card = event.target.closest('[data-open-blog-card]');
      if (card && event.target === card) {
        event.preventDefault();
        openReader(card.dataset.openBlogCard);
      }
    }
  });
  $('myProfileStoriesGrid')?.addEventListener('click', handleStoryGridClick);
  $('profileModalBody')?.addEventListener('click', event => {
    const connBtn = event.target.closest('[data-open-connections]');
    if (connBtn) {
      openConnectionsModal(connBtn.dataset.openConnections, connBtn.dataset.userId, connBtn.dataset.username);
      return;
    }
    const followBtn = event.target.closest('[data-follow-user]');
    if (followBtn) {
      toggleFollowUser(Number(followBtn.dataset.followUser)).then(() => {
        if (activeProfileModalUsername) openAuthorProfileModal(activeProfileModalUsername);
      });
      return;
    }
    const subBtn = event.target.closest('[data-subscribe-user]');
    if (subBtn) {
      toggleSubscribeNewsletter(Number(subBtn.dataset.subscribeUser)).then(() => {
        if (activeProfileModalUsername) openAuthorProfileModal(activeProfileModalUsername);
      });
      return;
    }
    const msgBtn = event.target.closest('[data-message-user]');
    if (msgBtn) {
      const uid = Number(msgBtn.dataset.messageUser);
      closeProfileModal();
      setView('messages');
      loadDmConversations(uid);
      return;
    }
    const readAction = event.target.closest('button[data-action="read"]');
    if (readAction) {
      event.stopPropagation();
      closeProfileModal();
      openStoryStream(readAction.dataset.id);
      return;
    }
    const otherAction = event.target.closest('button[data-action]');
    if (otherAction) {
      handleStoryGridClick(event);
      return;
    }
    const card = event.target.closest('[data-open-blog-card]');
    if (card) {
      closeProfileModal();
      openStoryStream(card.dataset.openBlogCard);
      return;
    }
    handleStoryGridClick(event);
  });

  // Profile & Connections events
  $('editProfileToggleBtn')?.addEventListener('click', () => {
    if (!myProfileData) return;
    const p = myProfileData.profile;
    $('profDisplayName').value = p.display_name || '';
    $('profLocation').value = p.location || '';
    $('profWebsite').value = p.website || '';
    $('profBio').value = p.bio || '';
    $('profileEditForm').classList.toggle('hidden');
  });
  $('cancelProfileEditBtn')?.addEventListener('click', () => $('profileEditForm').classList.add('hidden'));
  $('profileEditForm')?.addEventListener('submit', saveMyProfile);
  $('myFollowersBtn')?.addEventListener('click', () => {
    if (myProfileData) openConnectionsModal('followers', myProfileData.profile.id, myProfileData.profile.username);
  });
  $('myFollowingBtn')?.addEventListener('click', () => {
    if (myProfileData) openConnectionsModal('following', myProfileData.profile.id, myProfileData.profile.username);
  });
  $('writersGrid')?.addEventListener('click', event => {
    const followBtn = event.target.closest('[data-follow-user]');
    if (followBtn) {
      toggleFollowUser(Number(followBtn.dataset.followUser));
      return;
    }
    const subBtn = event.target.closest('[data-subscribe-user]');
    if (subBtn) {
      toggleSubscribeNewsletter(Number(subBtn.dataset.subscribeUser));
      return;
    }
    const profBtn = event.target.closest('[data-open-profile]');
    if (profBtn) openAuthorProfileModal(profBtn.dataset.openProfile);
  });
  $('connectionsList')?.addEventListener('click', event => {
    const followBtn = event.target.closest('[data-follow-user]');
    if (followBtn) {
      toggleFollowUser(Number(followBtn.dataset.followUser)).then(() => closeConnectionsModal());
      return;
    }
    const profBtn = event.target.closest('[data-open-profile]');
    if (profBtn) {
      closeConnectionsModal();
      openAuthorProfileModal(profBtn.dataset.openProfile);
    }
  });
  $('closeProfileModalBtn')?.addEventListener('click', closeProfileModal);
  $('profileModal')?.addEventListener('click', event => {
    if (event.target === $('profileModal')) closeProfileModal();
  });
  $('closeConnectionsModalBtn')?.addEventListener('click', closeConnectionsModal);
  $('connectionsModal')?.addEventListener('click', event => {
    if (event.target === $('connectionsModal')) closeConnectionsModal();
  });

  // Moderation Queue events
  $('rescanSpamBtn')?.addEventListener('click', handleRescanSpam);
  $('moderationSection')?.addEventListener('click', event => {
    const modCommentBtn = event.target.closest('button[data-mod-comment]');
    if (modCommentBtn) {
      moderateComment(Number(modCommentBtn.dataset.id), modCommentBtn.dataset.modComment);
      return;
    }
    const delCommentBtn = event.target.closest('button[data-del-comment]');
    if (delCommentBtn) {
      deleteComment(Number(delCommentBtn.dataset.delComment));
      return;
    }
    const modBlogBtn = event.target.closest('button[data-mod-blog]');
    if (modBlogBtn) {
      moderateBlog(modBlogBtn.dataset.id, modBlogBtn.dataset.modBlog);
      return;
    }
    const delBlogBtn = event.target.closest('button[data-del-blog]');
    if (delBlogBtn) {
      deleteBlog(delBlogBtn.dataset.delBlog);
      return;
    }
    const openBlogBtn = event.target.closest('button[data-open-blog]');
    if (openBlogBtn) {
      openReader(openBlogBtn.dataset.openBlog);
    }
  });

  // Comments & Replies events inside Reader Modal
  $('showFlaggedComments')?.addEventListener('change', () => {
    if (activeReaderId) loadComments(activeReaderId);
  });
  $('commentForm')?.addEventListener('submit', event => {
    event.preventDefault();
    const input = $('commentInput');
    postComment(activeReaderId, input.value, null);
    input.value = '';
  });
  $('commentsList')?.addEventListener('click', event => {
    const mentionBtn = event.target.closest('[data-open-mention]');
    if (mentionBtn) {
      openAuthorProfileModal(mentionBtn.dataset.openMention);
      return;
    }
    const replyBtn = event.target.closest('button[data-reply-to]');
    if (replyBtn) {
      activeReplyParentId = Number(replyBtn.dataset.replyTo);
      activeEditCommentId = null;
      renderComments();
      return;
    }
    if (event.target.closest('button[data-cancel-reply]')) {
      activeReplyParentId = null;
      renderComments();
      return;
    }
    const editBtn = event.target.closest('button[data-edit-comment]');
    if (editBtn) {
      activeEditCommentId = Number(editBtn.dataset.editComment);
      activeReplyParentId = null;
      renderComments();
      return;
    }
    if (event.target.closest('button[data-cancel-edit-comment]')) {
      activeEditCommentId = null;
      renderComments();
      return;
    }
    const reportBtn = event.target.closest('button[data-report-comment]');
    if (reportBtn) {
      reportComment(Number(reportBtn.dataset.reportComment));
      return;
    }
    const modBtn = event.target.closest('button[data-comment-mod]');
    if (modBtn) {
      moderateComment(Number(modBtn.dataset.commentId), modBtn.dataset.commentMod);
      return;
    }
    const delBtn = event.target.closest('button[data-delete-comment]');
    if (delBtn) {
      deleteComment(Number(delBtn.dataset.deleteComment));
    }
  });
  $('commentsList')?.addEventListener('submit', event => {
    const replyForm = event.target.closest('form[data-reply-form]');
    if (replyForm) {
      event.preventDefault();
      const textarea = replyForm.querySelector('textarea');
      postComment(activeReaderId, textarea.value, Number(replyForm.dataset.replyForm));
      return;
    }
    const editForm = event.target.closest('form[data-edit-comment-form]');
    if (editForm) {
      event.preventDefault();
      const textarea = editForm.querySelector('textarea');
      saveEditedComment(Number(editForm.dataset.editCommentForm), textarea.value);
    }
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
      closeCategoryModal();
      closeSettingsModal();
      closeProfileModal();
      closeConnectionsModal();
      closeLikesModal();
      closeReportBlogModal();
      closeShareModal();
      closeLightbox();
      closeMobileDrawer();
      closeNewsletterAnalyticsModal();
    }
  });


  $('feedSearchInput')?.addEventListener('input', renderSocialFeed);
  $('feedScopeTabs')?.addEventListener('click', event => {
    const btn = event.target.closest('button[data-social-scope]');
    if (!btn) return;
    communityFeedScope = btn.dataset.socialScope;
    $('feedScopeTabs').querySelectorAll('.chip').forEach(c => c.classList.toggle('selected', c === btn));
    loadCommunityFeed();
  });
  function handleFeedCardEvents(event) {
    const lbTile = event.target.closest('[data-lightbox-src]');
    if (lbTile) {
      openLightbox(lbTile.dataset.lightboxSrc);
      return;
    }
    const profileEl = event.target.closest('[data-open-profile]');
    if (profileEl) {
      openAuthorProfileModal(profileEl.dataset.openProfile);
      return;
    }
    const followBtn = event.target.closest('[data-feed-follow]');
    if (followBtn) {
      toggleFollowUser(Number(followBtn.dataset.feedFollow)).then(() => loadCommunityFeed());
      return;
    }
    const subBtn = event.target.closest('[data-feed-subscribe]');
    if (subBtn) {
      toggleSubscribeNewsletter(Number(subBtn.dataset.feedSubscribe));
      return;
    }
    const likersBtn = event.target.closest('[data-open-likers]');
    if (likersBtn) {
      openLikesModal(likersBtn.dataset.openLikers);
      return;
    }
    const likeBtn = event.target.closest('[data-feed-like]');
    if (likeBtn) {
      toggleLikeBlog(likeBtn.dataset.feedLike);
      return;
    }
    const commentBtn = event.target.closest('[data-feed-comment]');
    if (commentBtn) {
      openReader(commentBtn.dataset.feedComment);
      setTimeout(() => $('commentsSection')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 120);
      return;
    }
    const bmBtn = event.target.closest('[data-feed-bookmark]');
    if (bmBtn) {
      toggleBookmarkBlog(bmBtn.dataset.feedBookmark);
      return;
    }
    const reportBlogBtn = event.target.closest('[data-report-blog]');
    if (reportBlogBtn) {
      openReportBlogModal(reportBlogBtn.dataset.reportBlog);
      return;
    }
    const shareBtn = event.target.closest('[data-feed-share]');
    if (shareBtn) {
      openShareModal(shareBtn.dataset.feedShare);
      return;
    }
    const bodyEl = event.target.closest('[data-open-feed-reader]');
    if (bodyEl) {
      openStoryStream(bodyEl.dataset.openFeedReader);
    }
  }
  $('socialFeedStream')?.addEventListener('click', handleFeedCardEvents);
  $('similarFeedStream')?.addEventListener('click', handleFeedCardEvents);
  $('storyStreamList')?.addEventListener('click', handleFeedCardEvents);
  $('closeStoryStreamBtn')?.addEventListener('click', () => {
    setView('feed');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  function scrollStreamBySlide(direction) {
    const listEl = $('storyStreamList');
    if (!listEl) return;
    const h = listEl.clientHeight || window.innerHeight;
    listEl.scrollBy({ top: direction * h, behavior: 'smooth' });
  }

  $('streamPrevBtn')?.addEventListener('click', () => scrollStreamBySlide(-1));
  $('streamNextBtn')?.addEventListener('click', () => scrollStreamBySlide(1));

  $('storyStreamList')?.addEventListener('scroll', () => {
    const listEl = $('storyStreamList');
    const countLabel = $('streamCountLabel');
    if (!listEl || !countLabel || !streamOrderedIds.length) return;
    const h = listEl.clientHeight || 1;
    const idx = Math.min(streamOrderedIds.length, Math.max(1, Math.round(listEl.scrollTop / h) + 1));
    countLabel.textContent = `${idx} / ${streamOrderedIds.length} · Swipe up for next`;
  });

  document.addEventListener('keydown', event => {
    if (currentView !== 'stream') return;
    if (!$('readerModal')?.classList.contains('hidden')) return;
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      scrollStreamBySlide(1);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      scrollStreamBySlide(-1);
    }
  });
  $('dismissSimilarBtn')?.addEventListener('click', () => {
    lastLikedBlogId = null;
    $('similarFeedSection')?.classList.add('hidden');
  });

  // Sidebar account & Settings modal events
  applyPrefs();
  $('sidebarAccountTrigger')?.addEventListener('click', () => {
    if (currentUser) openSettingsModal();
    else openAuthModal();
  });
  $('sidebarAccountTrigger')?.addEventListener('keydown', event => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (currentUser) openSettingsModal();
      else openAuthModal();
    }
  });
  $('openSettingsBtn')?.addEventListener('click', openSettingsModal);
  $('sidebarLogoutBtn')?.addEventListener('click', logout);
  $('sidebarSignInBtn')?.addEventListener('click', openAuthModal);
  $('closeSettingsBtn')?.addEventListener('click', closeSettingsModal);
  $('cancelSettingsBtn')?.addEventListener('click', closeSettingsModal);
  $('settingsLogoutBtn')?.addEventListener('click', logout);
  $('settingsGoProfileBtn')?.addEventListener('click', () => {
    closeSettingsModal();
    setView('profile');
  });
  $('settingsForm')?.addEventListener('submit', saveSettings);
  $('settingsModal')?.addEventListener('click', event => {
    if (event.target === $('settingsModal')) closeSettingsModal();
  });

  // Category modal events
  syncDynamicTopics();
  $('openCategoryModalBtn')?.addEventListener('click', openCategoryModal);
  $('closeCategoryModalBtn')?.addEventListener('click', closeCategoryModal);
  $('cancelCategoryBtn')?.addEventListener('click', closeCategoryModal);
  $('categoryForm')?.addEventListener('submit', handleCategorySubmit);
  $('savedCategoriesList')?.addEventListener('click', event => {
    const btn = event.target.closest('button[data-remove-cat]');
    if (!btn) return;
    removeCustomCategory(btn.dataset.removeCat);
  });
  $('categoryModal')?.addEventListener('click', event => {
    if (event.target === $('categoryModal')) closeCategoryModal();
  });

  checkSession();
});
