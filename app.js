const DEFAULT_ITEMS = Array.isArray(window.INITIAL_ITEMS) ? window.INITIAL_ITEMS : [];

const STORAGE_KEY = "inventory-items-v2";
const form = document.getElementById("product-form");
const nameInput = document.getElementById("name");
const categoryInput = document.getElementById("category");
const qtyInput = document.getElementById("qty");
const priceInput = document.getElementById("price");
const tableBody = document.getElementById("table-body");
const emptyState = document.getElementById("empty");
const totals = document.getElementById("totals");
const search = document.getElementById("search");
const submitBtn = document.getElementById("submit-btn");
const resetBtn = document.getElementById("reset-btn");
const countPill = document.getElementById("count-pill");
const formHint = document.getElementById("form-hint");
const categoryList = document.getElementById("category-list");
const categoryFilter = document.getElementById("category-filter");
const connectBtn = document.getElementById("connect-btn");
const syncStatus = document.getElementById("sync-status");

let items = [];
let editingId = null;
let fileHandle = null;
let pendingWrite = Promise.resolve();
const FS_SUPPORTED = "showSaveFilePicker" in window;
const DB_NAME = "inventory-sync-db";
const DB_STORE = "file-handles";

const fmtMoney = (value) => new Intl.NumberFormat("ru-RU", {
  style: "currency",
  currency: "RUB",
  maximumFractionDigits: 2
}).format(value || 0);

const normalizeText = (value) => String(value || "").trim();
const normalizeCategory = (value) => normalizeText(value) || "Без категории";

const toStorageItem = (data) => ({
  id: data.id || crypto.randomUUID(),
  name: normalizeText(data.name),
  category: normalizeCategory(data.category),
  qty: Number(data.qty) || 0,
  price: Number(data.price) || 0
});

const save = () => {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
  queueWriteToFile();
};

const load = () => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      items = Array.isArray(parsed) ? parsed.map(toStorageItem) : [];
    } else {
      items = DEFAULT_ITEMS.map(toStorageItem);
    }
  } catch {
    items = DEFAULT_ITEMS.map(toStorageItem);
  }
};

const openDb = () => new Promise((resolve, reject) => {
  const request = indexedDB.open(DB_NAME, 1);
  request.onupgradeneeded = () => {
    request.result.createObjectStore(DB_STORE);
  };
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

const waitForTx = (tx) => new Promise((resolve, reject) => {
  tx.oncomplete = () => resolve();
  tx.onerror = () => reject(tx.error);
  tx.onabort = () => reject(tx.error);
});

const waitForRequest = (request) => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

const storeFileHandle = async (handle) => {
  try {
    const db = await openDb();
    const tx = db.transaction(DB_STORE, "readwrite");
    tx.objectStore(DB_STORE).put(handle, "primary");
    await waitForTx(tx);
    db.close();
  } catch {
    // ignore storage errors
  }
};

const getStoredHandle = async () => {
  try {
    const db = await openDb();
    const tx = db.transaction(DB_STORE, "readonly");
    const request = tx.objectStore(DB_STORE).get("primary");
    const handle = await waitForRequest(request);
    await waitForTx(tx);
    db.close();
    return handle || null;
  } catch {
    return null;
  }
};

const ensureFilePermission = async (handle, writeMode) => {
  if (!handle) return false;
  const options = writeMode ? { mode: "readwrite" } : {};
  let permission = await handle.queryPermission(options);
  if (permission === "granted") return true;
  permission = await handle.requestPermission(options);
  return permission === "granted";
};

const updateSyncStatus = (text, isActive) => {
  syncStatus.textContent = text;
  syncStatus.classList.toggle("is-active", Boolean(isActive));
};

const queueWriteToFile = () => {
  if (!fileHandle) return;
  const payload = JSON.stringify(items, null, 2);
  pendingWrite = pendingWrite.then(async () => {
    try {
      const hasPermission = await ensureFilePermission(fileHandle, true);
      if (!hasPermission) {
        updateSyncStatus("Нет доступа к файлу", false);
        return;
      }
      const writable = await fileHandle.createWritable();
      await writable.write(payload);
      await writable.close();
      updateSyncStatus("Файл синхронизирован", true);
    } catch {
      updateSyncStatus("Ошибка записи файла", false);
    }
  });
};

const connectFile = async () => {
  if (!FS_SUPPORTED) return;
  try {
    const handle = await window.showSaveFilePicker({
      suggestedName: "data.json",
      types: [
        {
          description: "JSON",
          accept: { "application/json": [".json"] }
        }
      ]
    });
    fileHandle = handle;
    await storeFileHandle(handle);
    const file = await fileHandle.getFile();
    const text = await file.text();
    if (text.trim()) {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) {
        items = parsed.map(toStorageItem);
        localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
      }
    } else {
      queueWriteToFile();
    }
    updateSyncStatus("Файл подключен", true);
    render();
  } catch {
    updateSyncStatus("Файл не подключен", false);
  }
};

const restoreFileConnection = async () => {
  const stored = await getStoredHandle();
  if (!stored) return;
  const hasPermission = await ensureFilePermission(stored, false);
  if (!hasPermission) {
    updateSyncStatus("Файл не подключен", false);
    return;
  }
  fileHandle = stored;
  try {
    const file = await fileHandle.getFile();
    const text = await file.text();
    if (text.trim()) {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) {
        items = parsed.map(toStorageItem);
        localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
      }
    }
    updateSyncStatus("Файл подключен", true);
    render();
  } catch {
    updateSyncStatus("Файл не подключен", false);
  }
};

const resetForm = () => {
  form.reset();
  editingId = null;
  submitBtn.textContent = "Добавить позицию";
  formHint.textContent = "Заполните форму и нажмите «Добавить позицию».";
};

const updateTotals = (visibleItems) => {
  const totalQty = visibleItems.reduce((sum, item) => sum + item.qty, 0);
  const totalSum = visibleItems.reduce((sum, item) => sum + item.qty * item.price, 0);
  totals.innerHTML = `
    <div><strong>Итого по экрану:</strong> ${visibleItems.length} позиций</div>
    <div>Общее количество: <strong>${totalQty}</strong> шт.</div>
    <div>Общая стоимость: <strong>${fmtMoney(totalSum)}</strong></div>
  `;
  countPill.textContent = `${visibleItems.length} позиций`;
};

const getCategories = () => {
  const set = new Set();
  items.forEach((item) => set.add(item.category));
  return Array.from(set).sort((a, b) => a.localeCompare(b, "ru"));
};

const updateCategoryOptions = () => {
  const categories = getCategories();

  categoryList.innerHTML = "";
  categories.forEach((cat) => {
    const option = document.createElement("option");
    option.value = cat;
    categoryList.appendChild(option);
  });

  const selected = categoryFilter.value;
  categoryFilter.innerHTML = "<option value=\"\">Все категории</option>";
  categories.forEach((cat) => {
    const option = document.createElement("option");
    option.value = cat;
    option.textContent = cat;
    categoryFilter.appendChild(option);
  });

  if (selected) {
    categoryFilter.value = categories.includes(selected) ? selected : "";
  }
};

const render = () => {
  const term = search.value.trim().toLowerCase();
  const category = categoryFilter.value;
  const visibleItems = items.filter((item) => {
    const matchesName = item.name.toLowerCase().includes(term);
    const matchesCategory = category ? item.category === category : true;
    return matchesName && matchesCategory;
  });

  tableBody.innerHTML = "";
  if (visibleItems.length === 0) {
    emptyState.hidden = false;
  } else {
    emptyState.hidden = true;
    visibleItems.forEach((item) => {
      const row = document.createElement("tr");
      row.innerHTML = `
        <td>${item.name}</td>
        <td>${item.category}</td>
        <td>${item.qty}</td>
        <td>${fmtMoney(item.price)}</td>
        <td>${fmtMoney(item.qty * item.price)}</td>
        <td class=\"actions-cell\" style=\"text-align:right; white-space:nowrap;\">
          <button class=\"btn btn-ghost\" data-action=\"edit\" data-id=\"${item.id}\">Редакт.</button>
          <button class=\"btn btn-danger\" data-action=\"delete\" data-id=\"${item.id}\">Удалить</button>
        </td>
      `;
      tableBody.appendChild(row);
    });
  }

  updateCategoryOptions();
  updateTotals(visibleItems);
};

const upsertItem = (data) => {
  const payload = toStorageItem(data);
  if (editingId) {
    items = items.map((item) => item.id === editingId ? { ...item, ...payload } : item);
  } else {
    items.unshift(payload);
  }
  save();
  render();
  resetForm();
};

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const name = normalizeText(nameInput.value);
  const category = normalizeCategory(categoryInput.value);
  const qty = Number(qtyInput.value);
  const price = Number(priceInput.value);

  if (!name || qty < 0 || price < 0 || Number.isNaN(qty) || Number.isNaN(price)) {
    formHint.textContent = "Проверьте, что все поля заполнены корректно.";
    return;
  }

  upsertItem({ name, category, qty, price });
});

resetBtn.addEventListener("click", resetForm);

tableBody.addEventListener("click", (event) => {
  const btn = event.target.closest("button");
  if (!btn) return;
  const id = btn.getAttribute("data-id");
  const action = btn.getAttribute("data-action");
  if (action === "delete") {
    items = items.filter((item) => item.id !== id);
    save();
    render();
  }
  if (action === "edit") {
    const item = items.find((entry) => entry.id === id);
    if (!item) return;
    editingId = id;
    nameInput.value = item.name;
    categoryInput.value = item.category;
    qtyInput.value = item.qty;
    priceInput.value = item.price;
    submitBtn.textContent = "Сохранить изменения";
    formHint.textContent = "Вы редактируете позицию. Нажмите «Сохранить изменения».";
    nameInput.focus();
  }
});

search.addEventListener("input", render);
categoryFilter.addEventListener("change", render);
connectBtn.addEventListener("click", connectFile);

load();
render();

if (!FS_SUPPORTED) {
  connectBtn.disabled = true;
  updateSyncStatus("Браузер не поддерживает автосохранение", false);
} else {
  restoreFileConnection();
}

