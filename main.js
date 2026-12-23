const API_BASE = 'http://127.0.0.1:8000/blogs';
const $ = (id) => document.getElementById(id);
let blogs = [];
let currentView = 'all';
let currentCategory = 'All';
let activeReaderId = null;
let toastTimer;

function normalizeBlog(blog) {
  return {
    ...blog,
    id: String(blog.id),
    createdAt: blog.created_at.endsWith('Z') ? blog.created_at : `${blog.created_at}Z`,
    updatedAt: blog.updated_at.endsWith('Z') ? blog.updated_at : `${blog.updated_at}Z`,
  };
}

async function loadBlogs() {
  try {
    const response = await fetch(`${API_BASE}/`);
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
      <div class="card-top"><span class="category-tag">${escapeHTML(blog.category)}</span><span class="status-tag ${blog.status}">${blog.status === 'published' ? '● Published' : '○ Draft'}</span></div>
      <h3>${escapeHTML(blog.title)}</h3>
      <p class="excerpt">${escapeHTML(blog.excerpt || blog.content.slice(0, 150))}</p>
      <div class="card-bottom"><span class="card-date">Updated ${formatDate(blog.updatedAt)}</span><div class="card-actions">
        <button class="text-action" data-action="read" data-id="${blog.id}">Read</button>
        <button class="text-action" data-action="edit" data-id="${blog.id}">Edit</button>
        <button class="text-action" data-action="delete" data-id="${blog.id}">Delete</button>
      </div></div>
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

function openEditor(blog = null) {
  $('blogForm').reset();
  $('blogId').value = blog?.id || '';
  $('blogTitle').value = blog?.title || '';
  $('blogCategory').value = blog?.category || 'Personal';
  $('blogStatus').value = blog?.status || 'draft';
  $('blogExcerpt').value = blog?.excerpt || '';
  $('blogContent').value = blog?.content || '';
  $('editorTitle').textContent = blog ? 'Edit your story' : 'Create a story';
  $('saveBtn').textContent = blog ? 'Update story' : 'Save story';
  updateWordCount();
  $('editorModal').classList.remove('hidden');
  document.body.style.overflow = 'hidden';
  setTimeout(() => $('blogTitle').focus(), 50);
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
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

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
  $('readerMeta').textContent = `${blog.status === 'published' ? 'Published' : 'Draft'} · Updated ${formatDate(blog.updatedAt)}`;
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
    const response = await fetch(`${API_BASE}/${id}`, { method: 'DELETE' });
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
  const words = $('blogContent').value.trim().split(/\s+/).filter(Boolean).length;
  $('wordCount').textContent = `${words} ${words === 1 ? 'word' : 'words'}`;
}

document.addEventListener('DOMContentLoaded', () => {
  $('todayLabel').textContent = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short' }).format(new Date());
  document.querySelectorAll('.nav-item').forEach(btn => btn.addEventListener('click', () => setView(btn.dataset.view)));
  document.querySelectorAll('.chip').forEach(btn => btn.addEventListener('click', () => {
    currentCategory = btn.dataset.category;
    document.querySelectorAll('.chip').forEach(chip => chip.classList.toggle('selected', chip === btn));
    render();
  }));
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
  loadBlogs();
});