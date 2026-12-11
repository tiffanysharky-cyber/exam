(() => {
  "use strict";

  const CATEGORIES = window.PARASITE_CATEGORIES || [];
  const BASE_DATA = window.PARASITE_DATA || [];
  const CAT_MAP = Object.fromEntries(CATEGORIES.map((c) => [c.id, c]));

  const LS_KEYS = {
    notes: "parasite_157_notes_v1",
    unfamiliar: "parasite_157_unfamiliar_v1",
    mistakes: "parasite_157_mistakes_v1",
    history: "parasite_157_history_v1",
    customPhotos: "parasite_157_custom_photos_v1",
  };
  const USER_DATA_TABLE = "parasite_user_data";
  const LEGACY_MIGRATION_KEY = "parasite_157_legacy_migration_v1";
  const EMPTY_USER_DATA = {
    notes: {},
    unfamiliar: {},
    mistakes: {},
    history: [],
    customPhotos: {},
  };

  let supabaseClient = null;
  let activeUser = null;
  let cloudSaveTimer = null;
  let cloudSaveQueue = Promise.resolve();
  let appInitialized = false;

  function loadJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function saveJSON(key, val) {
    try {
      const storageKey = activeUser ? `${key}::${activeUser.id}` : key;
      localStorage.setItem(storageKey, JSON.stringify(val));
      if (activeUser && supabaseClient) scheduleCloudSave();
    } catch (e) {
      alert("瀏覽器儲存空間不足：" + e.message);
    }
  }

  function getUserData() {
    return {
      notes: state.notes,
      unfamiliar: state.unfamiliar,
      mistakes: state.mistakes,
      history: state.history,
      customPhotos: state.customPhotos,
    };
  }

  function applyUserData(data) {
    const source = data && typeof data === "object" ? data : EMPTY_USER_DATA;
    state.notes = source.notes && typeof source.notes === "object" ? source.notes : {};
    state.unfamiliar = source.unfamiliar && typeof source.unfamiliar === "object" ? source.unfamiliar : {};
    state.mistakes = source.mistakes && typeof source.mistakes === "object" ? source.mistakes : {};
    state.history = Array.isArray(source.history) ? source.history : [];
    state.customPhotos = source.customPhotos && typeof source.customPhotos === "object" ? source.customPhotos : {};
  }

  function getLegacyUserData() {
    return {
      notes: loadJSON(LS_KEYS.notes, {}),
      unfamiliar: loadJSON(LS_KEYS.unfamiliar, {}),
      mistakes: loadJSON(LS_KEYS.mistakes, {}),
      history: loadJSON(LS_KEYS.history, []),
      customPhotos: loadJSON(LS_KEYS.customPhotos, {}),
    };
  }

  function hasSavedUserData(data) {
    return Object.values(data).some((value) =>
      Array.isArray(value) ? value.length > 0 : Object.keys(value || {}).length > 0
    );
  }

  function setAuthStatus(message, kind = "") {
    const status = document.getElementById("auth-status");
    status.textContent = message;
    status.dataset.state = kind;
  }

  function setAuthMessage(message, kind = "") {
    const messageEl = document.getElementById("auth-message");
    messageEl.textContent = message;
    messageEl.dataset.state = kind;
  }

  async function saveUserDataToCloud() {
    if (!activeUser || !supabaseClient) return;
    const user = activeUser;
    const userData = getUserData();
    const cacheKey = `parasite_157_user_data_${user.id}`;

    try {
      localStorage.setItem(cacheKey, JSON.stringify(userData));
    } catch (error) {
      setAuthStatus("本機快取空間不足，雲端同步中", "warning");
    }

    cloudSaveQueue = cloudSaveQueue.catch(() => {}).then(async () => {
      if (!activeUser || activeUser.id !== user.id) return;
      const { error } = await supabaseClient.from(USER_DATA_TABLE).upsert({
        user_id: user.id,
        study_data: userData,
        updated_at: new Date().toISOString(),
      }, { onConflict: "user_id" });
      if (error) throw error;
      if (activeUser?.id === user.id) setAuthStatus(`已同步：${user.email}`, "success");
    });

    return cloudSaveQueue;
  }

  function scheduleCloudSave() {
    clearTimeout(cloudSaveTimer);
    cloudSaveTimer = setTimeout(() => {
      saveUserDataToCloud().catch((error) => {
        setAuthStatus(`同步失敗，已保留本機快取：${error.message}`, "error");
      });
    }, 700);
  }

  async function flushCloudSave() {
    clearTimeout(cloudSaveTimer);
    await saveUserDataToCloud();
  }

  const state = {
    view: "review",
    notes: loadJSON(LS_KEYS.notes, {}),
    unfamiliar: loadJSON(LS_KEYS.unfamiliar, {}),
    mistakes: loadJSON(LS_KEYS.mistakes, {}),
    history: loadJSON(LS_KEYS.history, []),
    customPhotos: loadJSON(LS_KEYS.customPhotos, {}),

    // Single-specimen Review state
    reviewCategory: "all",
    reviewSearch: "",
    filterUnfamiliar: false,
    filterWrong: false,
    filterHasNotes: false,
    reviewIndex: 0,
    photoIndexById: {},

    // Flashcard state
    fcCards: [],
    fcIndex: 0,
    fcFlipped: false,
    fcPhotoIdx: 0,

    // Exam state
    selectedIds: new Set(BASE_DATA.map((s) => s.id)),
    examCats: new Set(CATEGORIES.filter((c) => c.id !== "all").map((c) => c.id)),
    exam: null,
  };

  function getPhotos(sp) {
    const custom = state.customPhotos[sp.id] || [];
    const photos = sp.photos || [];
    if (sp.category === "nematoda" || sp.category === "cestoda") {
      return [...photos.filter((photo) => photo.source === "lab"), ...photos.filter((photo) => photo.source !== "lab"), ...custom];
    }
    return [...photos, ...custom];
  }

  function shuffleArray(arr) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  function escapeHTML(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function updateGlobalCounts() {
    const unCount = Object.values(state.unfamiliar).filter(Boolean).length;
    const wrongSpeciesCount = Object.values(state.mistakes).filter((v) => v > 0).length;
    const totalMistakes = Object.values(state.mistakes).reduce((a, b) => a + (b || 0), 0);

    document.getElementById("unfamiliar-count").textContent = unCount;
    document.getElementById("wrong-species-count").textContent = wrongSpeciesCount;
    document.getElementById("nav-mistake-count").textContent = totalMistakes;
  }

  function toggleUnfamiliar(spId) {
    if (state.unfamiliar[spId]) delete state.unfamiliar[spId];
    else state.unfamiliar[spId] = true;
    saveJSON(LS_KEYS.unfamiliar, state.unfamiliar);
    updateGlobalCounts();
  }

  // ==================== NAVIGATION ====================
  function switchView(viewName) {
    state.view = viewName;
    document.querySelectorAll(".nav-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.view === viewName);
    });
    document.querySelectorAll(".view").forEach((v) => {
      v.classList.toggle("active", v.id === `view-${viewName}`);
    });

    if (viewName === "review") renderSingleReview();
    if (viewName === "flashcard") {
      if (state.fcCards.length === 0 || document.getElementById("fc-scope").value !== "all") {
        buildFlashcards();
      } else {
        renderFlashcard();
      }
    }
    if (viewName === "exam" && (!state.exam || !state.exam.running)) renderExamSetup();
    if (viewName === "mistakes") renderMistakesView();
  }

  document.querySelectorAll(".nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchView(btn.dataset.view));
  });

  // ==================== LIGHTBOX ====================
  const lightbox = document.getElementById("lightbox");
  const lightboxImg = document.getElementById("lightbox-img");
  const lightboxCaption = document.getElementById("lightbox-caption");

  function openLightbox(src, caption) {
    if (!src) return;
    lightboxImg.src = src;
    lightboxCaption.textContent = caption || "";
    lightbox.classList.remove("hidden");
  }

  function closeLightbox() {
    lightbox.classList.add("hidden");
    lightboxImg.src = "";
  }

  document.getElementById("lightbox-close").addEventListener("click", closeLightbox);
  lightbox.addEventListener("click", (e) => {
    if (e.target === lightbox) closeLightbox();
  });

  // ==================== VIEW 1: SINGLE-SPECIMEN REVIEW ====================
  function renderCategoryTabs() {
    const bar = document.getElementById("review-category-tabs");
    bar.innerHTML = "";
    CATEGORIES.forEach((cat) => {
      const cnt =
        cat.id === "all"
          ? BASE_DATA.length
          : BASE_DATA.filter((s) => s.category === cat.id).length;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `cat-tab ${state.reviewCategory === cat.id ? "active" : ""}`;
      btn.textContent = `${cat.name} (${cnt})`;
      btn.addEventListener("click", () => {
        state.reviewCategory = cat.id;
        state.reviewIndex = 0;
        renderSingleReview();
      });
      bar.appendChild(btn);
    });
  }

  function getFilteredReviewList() {
    const q = state.reviewSearch.trim().toLowerCase();
    return BASE_DATA.filter((sp) => {
      if (state.reviewCategory !== "all" && sp.category !== state.reviewCategory) return false;
      if (state.filterUnfamiliar && !state.unfamiliar[sp.id]) return false;
      if (state.filterWrong && !(state.mistakes[sp.id] > 0)) return false;
      const note = state.notes[sp.id] || "";
      if (state.filterHasNotes && !note.trim()) return false;
      if (q) {
        const hay = [
          sp.scientificName,
          sp.chineseName,
          sp.stage,
          sp.pdfPage,
          sp.features,
          sp.size,
          note,
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function uploadUserPhoto(spId, file) {
    const reader = new FileReader();
    reader.onload = (ev) => {
      const img = new Image();
      img.onload = () => {
        const maxDim = 800;
        let w = img.width;
        let h = img.height;
        if (Math.max(w, h) > maxDim) {
          const r = maxDim / Math.max(w, h);
          w = Math.round(w * r);
          h = Math.round(h * r);
        }
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        canvas.getContext("2d").drawImage(img, 0, 0, w, h);
        const dataUrl = canvas.toDataURL("image/jpeg", 0.82);
        if (!state.customPhotos[spId]) state.customPhotos[spId] = [];
        state.customPhotos[spId].push({
          path: dataUrl,
          label: "自訂上傳照片",
          source: "custom",
        });
        saveJSON(LS_KEYS.customPhotos, state.customPhotos);
        const sp = BASE_DATA.find((x) => x.id === spId);
        state.photoIndexById[spId] = getPhotos(sp).length - 1;
        renderSingleReview();
      };
      img.src = ev.target.result;
    };
    reader.readAsDataURL(file);
  }

  function renderSingleReview() {
    renderCategoryTabs();
    updateGlobalCounts();

    const list = getFilteredReviewList();
    const stageEl = document.getElementById("review-single-stage");
    const emptyEl = document.getElementById("review-empty");
    const bottomNav = document.getElementById("review-bottom-nav");
    const counterEl = document.getElementById("review-counter");

    if (list.length === 0) {
      stageEl.innerHTML = "";
      emptyEl.classList.remove("hidden");
      bottomNav.classList.add("hidden");
      counterEl.textContent = "0 / 0";
      return;
    }

    emptyEl.classList.add("hidden");
    bottomNav.classList.remove("hidden");

    if (state.reviewIndex >= list.length) state.reviewIndex = 0;
    if (state.reviewIndex < 0) state.reviewIndex = list.length - 1;

    const sp = list[state.reviewIndex];
    counterEl.textContent = `${state.reviewIndex + 1} / ${list.length}`;

    const photos = getPhotos(sp);
    const pIdx = Math.min(state.photoIndexById[sp.id] || 0, Math.max(0, photos.length - 1));
    state.photoIndexById[sp.id] = pIdx;
    const curPhoto = photos[pIdx];
    const isUnf = !!state.unfamiliar[sp.id];
    const wrongCnt = state.mistakes[sp.id] || 0;

    // Sync bottom unfamiliar button
    const botStar = document.getElementById("btn-rev-star");
    botStar.classList.toggle("active", isUnf);
    botStar.textContent = isUnf ? "⭐ 已標記不熟" : "⭐ 標記不熟";

    const card = document.createElement("article");
    card.className = `single-card ${isUnf ? "is-unfamiliar" : ""}`;

    // Meta bar
    card.innerHTML = `
      <div class="card-meta-bar">
        <div class="meta-left">
          <span class="cat-badge">${escapeHTML(sp.categoryZh)}</span>
          <span class="page-pill">114整理 ${escapeHTML(sp.pdfPage)}</span>
          ${wrongCnt > 0 ? `<span class="wrong-badge">曾錯 ${wrongCnt} 次</span>` : ""}
        </div>
        <span class="stage-badge">${escapeHTML(sp.stage)}</span>
      </div>
    `;

    // Photo stage
    const photoStage = document.createElement("div");
    photoStage.className = "photo-stage";
    if (curPhoto) {
      const img = document.createElement("img");
      img.src = curPhoto.path;
      img.alt = sp.scientificName;
      img.addEventListener("click", () => {
        openLightbox(curPhoto.path, `${sp.scientificName}（${sp.chineseName}）— ${curPhoto.label}`);
      });
      photoStage.appendChild(img);

      if (photos.length > 1) {
        const prevB = document.createElement("button");
        prevB.type = "button";
        prevB.className = "photo-nav-btn prev";
        prevB.textContent = "‹";
        prevB.addEventListener("click", (e) => {
          e.stopPropagation();
          state.photoIndexById[sp.id] = (pIdx - 1 + photos.length) % photos.length;
          renderSingleReview();
        });

        const nextB = document.createElement("button");
        nextB.type = "button";
        nextB.className = "photo-nav-btn next";
        nextB.textContent = "›";
        nextB.addEventListener("click", (e) => {
          e.stopPropagation();
          state.photoIndexById[sp.id] = (pIdx + 1) % photos.length;
          renderSingleReview();
        });

        photoStage.appendChild(prevB);
        photoStage.appendChild(nextB);
      }
    }
    card.appendChild(photoStage);

    // Photo caption + upload row
    const capBar = document.createElement("div");
    capBar.className = "photo-caption-bar";
    capBar.innerHTML = `
      <span>📷 ${escapeHTML(curPhoto ? curPhoto.label : "")} (${pIdx + 1}/${photos.length})</span>
      <div class="photo-tools-right">
        ${
          curPhoto && curPhoto.source === "custom"
            ? `<button type="button" class="link-btn danger-text" id="btn-del-custom-photo">刪除</button>`
            : ""
        }
        <label class="upload-mini-btn">
          ＋ 補照
          <input type="file" accept="image/*" hidden />
        </label>
      </div>
    `;
    capBar.querySelector("input").addEventListener("change", (e) => {
      if (e.target.files?.[0]) uploadUserPhoto(sp.id, e.target.files[0]);
    });
    const delBtn = capBar.querySelector("#btn-del-custom-photo");
    if (delBtn) {
      delBtn.addEventListener("click", () => {
        const baseLen = (sp.photos || []).length;
        const cIdx = pIdx - baseLen;
        if (cIdx >= 0) {
          state.customPhotos[sp.id].splice(cIdx, 1);
          saveJSON(LS_KEYS.customPhotos, state.customPhotos);
          state.photoIndexById[sp.id] = 0;
          renderSingleReview();
        }
      });
    }
    card.appendChild(capBar);

    // Title block
    const titleBlock = document.createElement("div");
    titleBlock.className = "card-title-block";
    titleBlock.innerHTML = `
      <div>
        <h2 class="card-sci sci-name">${escapeHTML(sp.scientificName)}</h2>
        <p class="card-chi">${escapeHTML(sp.chineseName)}</p>
      </div>
    `;
    const starBtn = document.createElement("button");
    starBtn.type = "button";
    starBtn.className = `star-btn ${isUnf ? "active" : ""}`;
    starBtn.textContent = isUnf ? "⭐ 不熟" : "☆ 標記";
    starBtn.addEventListener("click", () => {
      toggleUnfamiliar(sp.id);
      renderSingleReview();
    });
    titleBlock.appendChild(starBtn);
    card.appendChild(titleBlock);

    // Details & Notes
    const body = document.createElement("div");
    body.className = "card-details-body";
    body.innerHTML = `
      <div class="info-block size-block">
        <h4>📏 蟲體大小</h4>
        <p>${escapeHTML(sp.size)}</p>
      </div>
      <div class="info-block">
        <h4>🔬 特徵與鑑別重點</h4>
        <p class="multiline">${escapeHTML(sp.features)}</p>
      </div>
    `;

    const noteBlock = document.createElement("div");
    noteBlock.className = "info-block note-block";
    const noteHead = document.createElement("div");
    noteHead.className = "note-header-row";
    noteHead.innerHTML = `<h4>📝 個人筆記</h4>`;
    const savedHint = document.createElement("span");
    savedHint.className = "note-saved-hint";
    savedHint.textContent = "✓ 已自動儲存";
    noteHead.appendChild(savedHint);

    const ta = document.createElement("textarea");
    ta.placeholder = "輸入記憶口訣、易混淆處或老師補充...";
    ta.value = state.notes[sp.id] || "";
    let timer = null;
    ta.addEventListener("input", () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (ta.value.trim()) state.notes[sp.id] = ta.value;
        else delete state.notes[sp.id];
        saveJSON(LS_KEYS.notes, state.notes);
        savedHint.classList.add("visible");
        setTimeout(() => savedHint.classList.remove("visible"), 1300);
      }, 250);
    });

    noteBlock.appendChild(noteHead);
    noteBlock.appendChild(ta);
    body.appendChild(noteBlock);
    card.appendChild(body);

    stageEl.innerHTML = "";
    stageEl.appendChild(card);
  }

  function stepReview(delta) {
    const list = getFilteredReviewList();
    if (list.length === 0) return;
    state.reviewIndex = (state.reviewIndex + delta + list.length) % list.length;
    renderSingleReview();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  document.getElementById("btn-rev-prev").addEventListener("click", () => stepReview(-1));
  document.getElementById("btn-rev-next").addEventListener("click", () => stepReview(1));
  document.getElementById("btn-rev-star").addEventListener("click", () => {
    const list = getFilteredReviewList();
    if (!list.length) return;
    toggleUnfamiliar(list[state.reviewIndex].id);
    renderSingleReview();
  });

  // Touch swipe left/right for mobile single-card navigation
  let touchStartX = 0;
  let touchStartY = 0;
  const reviewStage = document.getElementById("review-single-stage");
  reviewStage.addEventListener("touchstart", (e) => {
    if (e.target.closest("textarea, button, input")) {
      touchStartX = 0;
      return;
    }
    touchStartX = e.changedTouches[0].clientX;
    touchStartY = e.changedTouches[0].clientY;
  }, { passive: true });
  reviewStage.addEventListener("touchend", (e) => {
    if (!touchStartX) return;
    const dx = e.changedTouches[0].clientX - touchStartX;
    const dy = e.changedTouches[0].clientY - touchStartY;
    if (Math.abs(dx) > 65 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      stepReview(dx < 0 ? 1 : -1);
    }
    touchStartX = 0;
  }, { passive: true });

  // Filters
  document.getElementById("review-search").addEventListener("input", (e) => {
    state.reviewSearch = e.target.value;
    state.reviewIndex = 0;
    renderSingleReview();
  });

  document.getElementById("filter-unfamiliar").addEventListener("click", (e) => {
    state.filterUnfamiliar = !state.filterUnfamiliar;
    e.currentTarget.classList.toggle("active", state.filterUnfamiliar);
    state.reviewIndex = 0;
    renderSingleReview();
  });

  document.getElementById("filter-wrong").addEventListener("click", (e) => {
    state.filterWrong = !state.filterWrong;
    e.currentTarget.classList.toggle("active", state.filterWrong);
    state.reviewIndex = 0;
    renderSingleReview();
  });

  document.getElementById("filter-has-notes").addEventListener("click", (e) => {
    state.filterHasNotes = !state.filterHasNotes;
    e.currentTarget.classList.toggle("active", state.filterHasNotes);
    state.reviewIndex = 0;
    renderSingleReview();
  });

  document.getElementById("btn-reset-review-filters").addEventListener("click", () => {
    state.reviewCategory = "all";
    state.reviewSearch = "";
    state.filterUnfamiliar = false;
    state.filterWrong = false;
    state.filterHasNotes = false;
    state.reviewIndex = 0;
    document.getElementById("review-search").value = "";
    document.querySelectorAll(".toggle-chip").forEach((c) => c.classList.remove("active"));
    renderSingleReview();
  });

  // Quick Jump Modal
  const jumpModal = document.getElementById("jump-modal");
  document.getElementById("btn-open-jump").addEventListener("click", () => {
    const list = getFilteredReviewList();
    const box = document.getElementById("jump-modal-list");
    box.innerHTML = "";
    list.forEach((sp, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `jump-item ${idx === state.reviewIndex ? "active" : ""}`;
      const badge = state.unfamiliar[sp.id] ? "⭐ " : "";
      btn.innerHTML = `
        <div class="jump-item-left">
          <span class="jump-item-sci sci-name">${idx + 1}. ${badge}${escapeHTML(sp.scientificName)}</span>
          <span class="jump-item-chi">${escapeHTML(sp.chineseName)} · ${escapeHTML(sp.categoryZh)}</span>
        </div>
        <span class="page-pill">${escapeHTML(sp.stage)}</span>
      `;
      btn.addEventListener("click", () => {
        state.reviewIndex = idx;
        jumpModal.classList.add("hidden");
        renderSingleReview();
      });
      box.appendChild(btn);
    });
    jumpModal.classList.remove("hidden");
  });

  document.getElementById("btn-close-jump").addEventListener("click", () => jumpModal.classList.add("hidden"));
  jumpModal.addEventListener("click", (e) => {
    if (e.target === jumpModal) jumpModal.classList.add("hidden");
  });

  // ==================== VIEW 2: FLASHCARD ====================
  function initFlashcardControls() {
    const sel = document.getElementById("fc-category");
    sel.innerHTML = CATEGORIES.map(
      (c) => `<option value="${c.id}">${escapeHTML(c.name)}</option>`
    ).join("");
  }

  function buildFlashcards() {
    const cat = document.getElementById("fc-category").value || "all";
    const scope = document.getElementById("fc-scope").value;
    const mode = document.getElementById("fc-mode").value;
    const doShuffle = document.getElementById("fc-shuffle").checked;

    const filtered = BASE_DATA.filter((sp) => {
      if (cat !== "all" && sp.category !== cat) return false;
      if (scope === "unfamiliar" && !state.unfamiliar[sp.id]) return false;
      if (scope === "wrong" && !(state.mistakes[sp.id] > 0)) return false;
      return getPhotos(sp).some((photo) => photo.source === "lab" || photo.source === "atlas");
    });

    let cards = [];
    filtered.forEach((sp) => {
      const photos = getPhotos(sp).filter((photo) => photo.source === "lab" || photo.source === "atlas");
      if (mode === "species") {
        cards.push({ species: sp, photoList: photos });
      } else {
        photos.forEach((p) => cards.push({ species: sp, photoList: [p] }));
      }
    });

    if (doShuffle) cards = shuffleArray(cards);
    state.fcCards = cards;
    state.fcIndex = 0;
    state.fcPhotoIdx = 0;
    state.fcFlipped = false;
    renderFlashcard();
  }

  function renderFlashcard() {
    const area = document.getElementById("fc-stage-area");
    const empty = document.getElementById("fc-empty");
    const fcEl = document.getElementById("flashcard");

    if (state.fcCards.length === 0) {
      area.classList.add("hidden");
      empty.classList.remove("hidden");
      return;
    }

    area.classList.remove("hidden");
    empty.classList.add("hidden");

    const cardItem = state.fcCards[state.fcIndex];
    const sp = cardItem.species;
    const photos = cardItem.photoList;
    if (state.fcPhotoIdx >= photos.length) state.fcPhotoIdx = 0;
    const curPhoto = photos[state.fcPhotoIdx];
    const imgSrc = curPhoto.quizPath || curPhoto.path;
    const isUnf = !!state.unfamiliar[sp.id];

    fcEl.classList.toggle("flipped", state.fcFlipped);

    // Front: image only
    document.getElementById("fc-front-img").src = imgSrc;
    const prevImgBtn = document.getElementById("fc-img-prev");
    const nextImgBtn = document.getElementById("fc-img-next");
    const numPill = document.getElementById("fc-img-num");
    const multi = photos.length > 1;
    prevImgBtn.classList.toggle("hidden", !multi);
    nextImgBtn.classList.toggle("hidden", !multi);
    numPill.classList.toggle("hidden", !multi);
    if (multi) numPill.textContent = `${state.fcPhotoIdx + 1}/${photos.length}`;

    const showHint = document.getElementById("fc-show-stage-hint").checked;
    const hintPill = document.getElementById("fc-front-hint");
    hintPill.textContent = sp.stage;
    hintPill.classList.toggle("hidden", !showHint);

    // Back
    document.getElementById("fc-back-cat").textContent = sp.categoryZh;
    document.getElementById("fc-back-stage").textContent = sp.stage;
    document.getElementById("fc-back-sci").textContent = sp.scientificName;
    document.getElementById("fc-back-chi").textContent = sp.chineseName;
    document.getElementById("fc-back-size").textContent = sp.size;
    document.getElementById("fc-back-features").textContent = sp.features;

    const noteArea = document.getElementById("fc-back-note");
    noteArea.value = state.notes[sp.id] || "";
    noteArea.oninput = () => {
      if (noteArea.value.trim()) state.notes[sp.id] = noteArea.value;
      else delete state.notes[sp.id];
      saveJSON(LS_KEYS.notes, state.notes);
    };

    const starTop = document.getElementById("fc-back-star");
    const starBot = document.getElementById("fc-toggle-unfamiliar-btn");
    starTop.classList.toggle("active", isUnf);
    starTop.textContent = isUnf ? "⭐ 已標記" : "☆ 不熟";
    starBot.classList.toggle("active", isUnf);
    starBot.textContent = isUnf ? "⭐ 已不熟" : "⭐ 不熟";

    document.getElementById("fc-counter").textContent = `${state.fcIndex + 1} / ${state.fcCards.length}`;
    document.getElementById("fc-progress-fill").style.width = `${((state.fcIndex + 1) / state.fcCards.length) * 100}%`;
  }

  function flipFlashcard() {
    if (!state.fcCards.length) return;
    state.fcFlipped = !state.fcFlipped;
    document.getElementById("flashcard").classList.toggle("flipped", state.fcFlipped);
  }

  document.getElementById("flashcard").addEventListener("click", (e) => {
    if (e.target.closest("textarea, button")) return;
    flipFlashcard();
  });
  document.getElementById("fc-flip-btn").addEventListener("click", flipFlashcard);

  document.getElementById("fc-img-prev").addEventListener("click", (e) => {
    e.stopPropagation();
    const len = state.fcCards[state.fcIndex]?.photoList.length || 1;
    state.fcPhotoIdx = (state.fcPhotoIdx - 1 + len) % len;
    renderFlashcard();
  });
  document.getElementById("fc-img-next").addEventListener("click", (e) => {
    e.stopPropagation();
    const len = state.fcCards[state.fcIndex]?.photoList.length || 1;
    state.fcPhotoIdx = (state.fcPhotoIdx + 1) % len;
    renderFlashcard();
  });

  document.getElementById("fc-prev").addEventListener("click", () => {
    if (!state.fcCards.length) return;
    state.fcIndex = (state.fcIndex - 1 + state.fcCards.length) % state.fcCards.length;
    state.fcPhotoIdx = 0;
    state.fcFlipped = false;
    renderFlashcard();
  });

  document.getElementById("fc-next").addEventListener("click", () => {
    if (!state.fcCards.length) return;
    state.fcIndex = (state.fcIndex + 1) % state.fcCards.length;
    state.fcPhotoIdx = 0;
    state.fcFlipped = false;
    renderFlashcard();
  });

  function toggleFcUnf() {
    if (!state.fcCards.length) return;
    toggleUnfamiliar(state.fcCards[state.fcIndex].species.id);
    renderFlashcard();
  }
  document.getElementById("fc-back-star").addEventListener("click", toggleFcUnf);
  document.getElementById("fc-toggle-unfamiliar-btn").addEventListener("click", toggleFcUnf);

  document.getElementById("fc-restart").addEventListener("click", buildFlashcards);
  document.getElementById("fc-category").addEventListener("change", buildFlashcards);
  document.getElementById("fc-scope").addEventListener("change", buildFlashcards);
  document.getElementById("fc-mode").addEventListener("change", buildFlashcards);
  document.getElementById("fc-shuffle").addEventListener("change", buildFlashcards);
  document.getElementById("fc-show-stage-hint").addEventListener("change", renderFlashcard);

  // ==================== VIEW 3: EXAM ====================
  function renderExamSetup() {
    document.getElementById("exam-setup").classList.remove("hidden");
    document.getElementById("exam-active").classList.add("hidden");
    document.getElementById("exam-summary").classList.add("hidden");

    const catBox = document.getElementById("exam-cat-checklist");
    catBox.innerHTML = "";
    CATEGORIES.filter((c) => c.id !== "all").forEach((cat) => {
      const items = BASE_DATA.filter((s) => s.category === cat.id);
      const pill = document.createElement("label");
      pill.className = "cat-check-pill";
      const checked = state.examCats.has(cat.id);
      pill.innerHTML = `<input type="checkbox" ${checked ? "checked" : ""} /> ${escapeHTML(cat.name)} (${items.length})`;
      pill.querySelector("input").addEventListener("change", (e) => {
        if (e.target.checked) {
          state.examCats.add(cat.id);
          items.forEach((s) => state.selectedIds.add(s.id));
        } else {
          state.examCats.delete(cat.id);
          items.forEach((s) => state.selectedIds.delete(s.id));
        }
        renderExamSpeciesChecklist();
      });
      catBox.appendChild(pill);
    });

    renderExamSpeciesChecklist();
  }

  function renderExamSpeciesChecklist() {
    const visible = BASE_DATA.filter((s) => state.examCats.has(s.category));
    const listBox = document.getElementById("exam-species-checklist");
    listBox.innerHTML = "";

    visible.forEach((sp) => {
      const row = document.createElement("label");
      row.className = "sp-check-item";
      const checked = state.selectedIds.has(sp.id);
      const mark = state.unfamiliar[sp.id] ? "⭐ " : state.mistakes[sp.id] > 0 ? "❌ " : "";
      row.innerHTML = `
        <input type="checkbox" ${checked ? "checked" : ""} />
        <span>${mark}<i class="sci-name">${escapeHTML(sp.scientificName)}</i> (${escapeHTML(sp.chineseName)})</span>
      `;
      row.querySelector("input").addEventListener("change", (e) => {
        if (e.target.checked) state.selectedIds.add(sp.id);
        else state.selectedIds.delete(sp.id);
        document.getElementById("exam-selected-count").textContent = state.selectedIds.size;
      });
      listBox.appendChild(row);
    });

    document.getElementById("exam-selected-count").textContent = state.selectedIds.size;
  }

  document.getElementById("preset-all-cats").addEventListener("click", () => {
    state.examCats = new Set(CATEGORIES.filter((c) => c.id !== "all").map((c) => c.id));
    state.selectedIds = new Set(BASE_DATA.map((s) => s.id));
    renderExamSetup();
  });

  document.getElementById("preset-parasites").addEventListener("click", () => {
    state.examCats = new Set(["protozoa", "trematoda", "cestoda", "nematoda"]);
    state.selectedIds = new Set(
      BASE_DATA.filter((s) => state.examCats.has(s.category)).map((s) => s.id)
    );
    renderExamSetup();
  });

  document.getElementById("preset-unfamiliar").addEventListener("click", () => {
    const unf = BASE_DATA.filter((s) => state.unfamiliar[s.id]);
    if (!unf.length) {
      alert("目前還沒標記任何「⭐ 不熟」項目喔！");
      return;
    }
    state.examCats = new Set(unf.map((s) => s.category));
    state.selectedIds = new Set(unf.map((s) => s.id));
    renderExamSetup();
  });

  document.getElementById("preset-wrong").addEventListener("click", () => {
    const wr = BASE_DATA.filter((s) => state.mistakes[s.id] > 0);
    if (!wr.length) {
      alert("目前沒有歷史錯題紀錄！");
      return;
    }
    state.examCats = new Set(wr.map((s) => s.category));
    state.selectedIds = new Set(wr.map((s) => s.id));
    renderExamSetup();
  });

  document.getElementById("picker-select-all").addEventListener("click", () => {
    BASE_DATA.filter((s) => state.examCats.has(s.category)).forEach((s) => state.selectedIds.add(s.id));
    renderExamSpeciesChecklist();
  });

  document.getElementById("picker-clear-all").addEventListener("click", () => {
    state.selectedIds.clear();
    renderExamSpeciesChecklist();
  });

  function startExamWithIds(targetIds, overrideCfg = null) {
    const spMap = Object.fromEntries(BASE_DATA.map((s) => [s.id, s]));
    const pool = targetIds.map((id) => spMap[id]).filter(Boolean);
    if (!pool.length) {
      alert("請至少選擇 1 個測驗項目！");
      return;
    }

    const mode = overrideCfg?.mode || document.querySelector('input[name="exam-mode"]:checked').value;
    const answerType = overrideCfg?.answerType || document.querySelector('input[name="answer-type"]:checked').value;
    const countVal = overrideCfg?.countVal || document.getElementById("exam-count").value;
    const photoMode = overrideCfg?.photoMode || document.getElementById("exam-photo-mode").value;

    let questions = [];
    pool.forEach((sp) => {
      const photos = getPhotos(sp);
      if (photoMode === "one-per-species") {
        const p = photos[Math.floor(Math.random() * photos.length)];
        questions.push({ species: sp, photo: p });
      } else {
        photos.forEach((p) => questions.push({ species: sp, photo: p }));
      }
    });

    // Always shuffle exam order
    questions = shuffleArray(questions);
    if (countVal !== "all") {
      const limit = parseInt(countVal, 10);
      if (questions.length > limit) questions = questions.slice(0, limit);
    }

    state.exam = {
      running: true,
      mode,
      answerType,
      questions,
      index: 0,
      correct: 0,
      wrongItems: [],
      durations: [],
      answered: false,
      timerHandle: null,
      secondsLeft: 20,
      qStartTs: Date.now(),
      targetIds: pool.map((s) => s.id),
      config: { mode, answerType, countVal, photoMode },
    };

    document.getElementById("exam-setup").classList.add("hidden");
    document.getElementById("exam-summary").classList.add("hidden");
    document.getElementById("exam-active").classList.remove("hidden");

    renderCurrentQuestion();
  }

  document.getElementById("btn-start-exam").addEventListener("click", () => {
    startExamWithIds([...state.selectedIds]);
  });

  function stopExamTimer() {
    if (state.exam?.timerHandle) {
      clearInterval(state.exam.timerHandle);
      state.exam.timerHandle = null;
    }
  }

  // Build 4 options with UNIQUE scientific names
  function buildMCOptions(targetSp) {
    const seenSci = new Set([targetSp.scientificName.toLowerCase()]);
    const distractors = [];

    const sameCat = shuffleArray(BASE_DATA.filter((s) => s.category === targetSp.category));
    const otherCat = shuffleArray(BASE_DATA.filter((s) => s.category !== targetSp.category));

    for (const cand of [...sameCat, ...otherCat]) {
      const key = cand.scientificName.toLowerCase();
      if (seenSci.has(key)) continue;
      seenSci.add(key);
      distractors.push(cand);
      if (distractors.length === 3) break;
    }

    return shuffleArray([targetSp, ...distractors]);
  }

  function normalizeSci(str) {
    return String(str || "")
      .toLowerCase()
      .replace(/spp\.?/g, "spp")
      .replace(/\./g, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function isTypedCorrect(userInput, sp) {
    const normIn = normalizeSci(userInput);
    if (!normIn) return false;
    const valid = [sp.scientificName, ...(sp.aliases || [])];
    return valid.some((v) => normalizeSci(v) === normIn);
  }

  function renderCurrentQuestion() {
    const ex = state.exam;
    if (!ex || !ex.running) return;
    stopExamTimer();

    if (ex.index >= ex.questions.length) {
      finishExam();
      return;
    }

    ex.answered = false;
    ex.qStartTs = Date.now();
    const q = ex.questions[ex.index];
    const sp = q.species;
    const imgSrc = q.photo.quizPath || q.photo.path;

    document.getElementById("exam-mode-badge").textContent =
      ex.mode === "timed20" ? "⏱️ 20秒正式考" : "🧘 不計時";
    document.getElementById("exam-q-counter").textContent = `${ex.index + 1} / ${ex.questions.length}`;
    document.getElementById("exam-live-ok").textContent = ex.correct;
    document.getElementById("exam-live-err").textContent = ex.wrongItems.length;

    const qImg = document.getElementById("exam-q-img");
    qImg.src = imgSrc;
    qImg.onclick = () => openLightbox(imgSrc, `第 ${ex.index + 1} 題`);

    document.getElementById("exam-feedback").classList.add("hidden");

    const mcBox = document.getElementById("exam-mc-box");
    const typingBox = document.getElementById("exam-typing-box");

    if (ex.answerType === "mc") {
      mcBox.classList.remove("hidden");
      typingBox.classList.add("hidden");
      const opts = buildMCOptions(sp);
      mcBox.innerHTML = "";
      opts.forEach((opt, i) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "mc-btn";
        btn.dataset.sci = opt.scientificName;
        btn.innerHTML = `
          <span class="mc-key">${i + 1}</span>
          <span class="sci-name">${escapeHTML(opt.scientificName)}</span>
        `;
        btn.addEventListener("click", () => submitAnswer(opt.scientificName));
        mcBox.appendChild(btn);
      });
    } else {
      mcBox.classList.add("hidden");
      typingBox.classList.remove("hidden");
      const input = document.getElementById("exam-typing-input");
      input.value = "";
      input.disabled = false;
      document.getElementById("btn-submit-typing").disabled = false;
      setTimeout(() => input.focus(), 50);
    }

    const timerWrap = document.getElementById("exam-timer-wrap");
    const timerSec = document.getElementById("exam-timer-sec");
    const timerBar = document.getElementById("exam-timer-bar");

    if (ex.mode === "timed20") {
      timerWrap.classList.remove("hidden");
      ex.secondsLeft = 20;
      timerSec.textContent = "20 秒";
      timerSec.classList.remove("warning");
      timerBar.classList.remove("warning");
      timerBar.style.width = "100%";

      ex.timerHandle = setInterval(() => {
        ex.secondsLeft -= 1;
        const s = Math.max(0, ex.secondsLeft);
        timerSec.textContent = `${s} 秒`;
        timerBar.style.width = `${(s / 20) * 100}%`;
        if (s <= 5) {
          timerSec.classList.add("warning");
          timerBar.classList.add("warning");
        }
        if (s <= 0) {
          stopExamTimer();
          submitAnswer("（逾時 20 秒未作答）", true);
        }
      }, 1000);
    } else {
      timerWrap.classList.add("hidden");
    }
  }

  function submitAnswer(chosenText, isTimeout = false) {
    const ex = state.exam;
    if (!ex || ex.answered) return;
    ex.answered = true;
    stopExamTimer();

    const elapsed = (Date.now() - ex.qStartTs) / 1000;
    ex.durations.push(Math.min(elapsed, ex.mode === "timed20" ? 20 : elapsed));

    const q = ex.questions[ex.index];
    const sp = q.species;
    let isCorrect = false;

    if (!isTimeout) {
      if (ex.answerType === "mc") {
        isCorrect = chosenText.toLowerCase() === sp.scientificName.toLowerCase();
      } else {
        isCorrect = isTypedCorrect(chosenText, sp);
      }
    }

    if (ex.answerType === "mc") {
      document.querySelectorAll("#exam-mc-box .mc-btn").forEach((b) => {
        b.disabled = true;
        if (b.dataset.sci.toLowerCase() === sp.scientificName.toLowerCase()) {
          b.classList.add("correct");
        } else if (b.dataset.sci === chosenText && !isCorrect) {
          b.classList.add("wrong");
        }
      });
    } else {
      document.getElementById("exam-typing-input").disabled = true;
      document.getElementById("btn-submit-typing").disabled = true;
    }

    if (isCorrect) {
      ex.correct += 1;
    } else {
      ex.wrongItems.push({
        species: sp,
        photo: q.photo,
        userAnswer: chosenText || "（未作答）",
      });
      state.mistakes[sp.id] = (state.mistakes[sp.id] || 0) + 1;
      saveJSON(LS_KEYS.mistakes, state.mistakes);
      updateGlobalCounts();
    }

    document.getElementById("exam-live-ok").textContent = ex.correct;
    document.getElementById("exam-live-err").textContent = ex.wrongItems.length;

    const fb = document.getElementById("exam-feedback");
    const banner = document.getElementById("exam-feedback-banner");
    fb.classList.remove("hidden");
    if (isCorrect) {
      banner.className = "feedback-banner ok";
      banner.textContent = "✅ 答對了！";
    } else {
      banner.className = "feedback-banner err";
      banner.textContent = isTimeout ? "⏱️ 時間到！自動計為錯誤" : `❌ 答錯了（你的回答：${chosenText}）`;
    }

    document.getElementById("fb-sci").textContent = sp.scientificName;
    document.getElementById("fb-chi").textContent = sp.chineseName;
    document.getElementById("fb-stage").textContent = `${sp.categoryZh} · ${sp.stage} · ${q.photo.label}`;
    document.getElementById("fb-size").textContent = `📏 ${sp.size}`;
    document.getElementById("fb-note").textContent = sp.quizNote ? `🔬 ${sp.quizNote}` : "";

    const fbStar = document.getElementById("fb-star-btn");
    const syncStar = () => {
      const unf = !!state.unfamiliar[sp.id];
      fbStar.classList.toggle("active", unf);
      fbStar.textContent = unf ? "⭐ 已標記不熟" : "⭐ 不熟標記";
    };
    syncStar();
    fbStar.onclick = () => {
      toggleUnfamiliar(sp.id);
      syncStar();
    };

    document.getElementById("btn-next-question").textContent =
      ex.index + 1 >= ex.questions.length ? "查看測驗總結 ›" : "下一題 ›";
  }

  document.getElementById("btn-submit-typing").addEventListener("click", () => {
    const val = document.getElementById("exam-typing-input").value.trim();
    if (!val) return;
    submitAnswer(val);
  });

  document.getElementById("exam-typing-input").addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      if (state.exam?.answered) goNextQuestion();
      else {
        const val = e.target.value.trim();
        if (val) submitAnswer(val);
      }
    }
  });

  function goNextQuestion() {
    if (!state.exam || !state.exam.running) return;
    state.exam.index += 1;
    renderCurrentQuestion();
  }

  document.getElementById("btn-next-question").addEventListener("click", goNextQuestion);

  document.getElementById("btn-quit-exam").addEventListener("click", () => {
    if (!state.exam) return;
    if (confirm("確定要提早結束測驗並結算成績嗎？")) {
      stopExamTimer();
      const answeredCount = state.exam.correct + state.exam.wrongItems.length;
      state.exam.questions = state.exam.questions.slice(0, answeredCount);
      finishExam();
    }
  });

  function finishExam() {
    const ex = state.exam;
    stopExamTimer();
    ex.running = false;

    const total = ex.questions.length;
    const correct = ex.correct;
    const wrongCount = ex.wrongItems.length;
    const pct = total > 0 ? Math.round((correct / total) * 100) : 0;
    const avgSec =
      ex.durations.length > 0
        ? (ex.durations.reduce((a, b) => a + b, 0) / ex.durations.length).toFixed(1) + "s"
        : "-";

    if (total > 0) {
      state.history.unshift({
        date: new Date().toLocaleString("zh-TW", { hour12: false }),
        mode: ex.mode,
        answerType: ex.answerType,
        total,
        correct,
        wrongCount,
        pct,
      });
      if (state.history.length > 40) state.history.length = 40;
      saveJSON(LS_KEYS.history, state.history);
    }

    document.getElementById("exam-active").classList.add("hidden");
    document.getElementById("exam-summary").classList.remove("hidden");

    document.getElementById("summary-percent").textContent = `${pct}%`;
    document.getElementById("summary-subtitle").textContent =
      `${ex.mode === "timed20" ? "計時 20 秒正式考" : "不計時練習"} · ${ex.answerType === "mc" ? "四選一" : "輸入學名"}`;
    document.getElementById("sum-total").textContent = total;
    document.getElementById("sum-correct").textContent = correct;
    document.getElementById("sum-wrong").textContent = wrongCount;
    document.getElementById("sum-avg-time").textContent = avgSec;

    document.getElementById("btn-retry-wrong-only").disabled = wrongCount === 0;
    document.getElementById("btn-mark-all-wrong-unfamiliar").disabled = wrongCount === 0;

    const listEl = document.getElementById("sum-mistakes-list");
    const titleEl = document.getElementById("sum-mistakes-title");

    if (wrongCount === 0) {
      titleEl.textContent = "🎉 太強了！本次測驗全數答對！";
      listEl.innerHTML = "";
    } else {
      titleEl.textContent = `本次共答錯 ${wrongCount} 題（錯題檢討）：`;
      listEl.innerHTML = "";
      ex.wrongItems.forEach((w) => {
        const imgSrc = w.photo.quizPath || w.photo.path;
        const card = document.createElement("div");
        card.className = "mistake-card";
        card.innerHTML = `
          <img src="${imgSrc}" alt="${escapeHTML(w.species.scientificName)}" />
          <div class="mistake-info">
            <div class="right-ans sci-name">正解：${escapeHTML(w.species.scientificName)}</div>
            <div><strong>${escapeHTML(w.species.chineseName)}</strong> (${escapeHTML(w.species.stage)})</div>
            <div class="your-ans">你的回答：${escapeHTML(w.userAnswer)}</div>
            <div style="color:var(--accent);font-size:0.78rem;margin-top:2px;">📏 ${escapeHTML(w.species.size)}</div>
            <div style="color:var(--ink-muted);font-size:0.78rem;margin-top:2px;">🔬 ${escapeHTML(w.species.quizNote)}</div>
          </div>
        `;
        card.querySelector("img").addEventListener("click", () => {
          openLightbox(imgSrc, `${w.species.scientificName} (${w.species.chineseName})`);
        });
        listEl.appendChild(card);
      });
    }
  }

  document.getElementById("btn-retry-wrong-only").addEventListener("click", () => {
    if (!state.exam?.wrongItems.length) return;
    const ids = [...new Set(state.exam.wrongItems.map((w) => w.species.id))];
    startExamWithIds(ids, state.exam.config);
  });

  document.getElementById("btn-mark-all-wrong-unfamiliar").addEventListener("click", () => {
    if (!state.exam) return;
    state.exam.wrongItems.forEach((w) => {
      state.unfamiliar[w.species.id] = true;
    });
    saveJSON(LS_KEYS.unfamiliar, state.unfamiliar);
    updateGlobalCounts();
    alert("已將本次所有錯題加入「⭐ 不熟標記」！之後可在複習或閃卡集中練習。");
  });

  document.getElementById("btn-retry-same").addEventListener("click", () => {
    if (!state.exam) return;
    startExamWithIds(state.exam.targetIds, state.exam.config);
  });

  document.getElementById("btn-back-to-setup").addEventListener("click", renderExamSetup);

  // ==================== VIEW 4: MISTAKES & HISTORY ====================
  function renderMistakesView() {
    updateGlobalCounts();
    const cumEl = document.getElementById("cumulative-mistakes-list");
    const histEl = document.getElementById("exam-history-list");
    const spMap = Object.fromEntries(BASE_DATA.map((s) => [s.id, s]));

    const sorted = Object.entries(state.mistakes)
      .filter(([, cnt]) => cnt > 0)
      .sort((a, b) => b[1] - a[1]);

    if (!sorted.length) {
      cumEl.innerHTML = `<div class="empty-state">目前尚無答錯紀錄！</div>`;
    } else {
      cumEl.innerHTML = "";
      sorted.forEach(([spId, cnt]) => {
        const sp = spMap[spId];
        if (!sp) return;
        const p0 = getPhotos(sp)[0];
        const thumb = p0 ? (p0.quizPath || p0.path) : "";
        const row = document.createElement("div");
        row.className = "cum-row";
        row.innerHTML = `
          <div class="cum-left">
            ${thumb ? `<img src="${thumb}" alt="" />` : ""}
            <div>
              <div class="sci-name" style="font-size:0.88rem;">${escapeHTML(sp.scientificName)}</div>
              <small style="color:var(--ink-muted)">${escapeHTML(sp.chineseName)} · ${escapeHTML(sp.categoryZh)}</small>
            </div>
          </div>
          <div style="display:flex;align-items:center;gap:6px;">
            <span class="cum-count">錯 ${cnt} 次</span>
            <button type="button" class="btn btn-sm btn-secondary">去複習</button>
          </div>
        `;
        row.querySelector("button").addEventListener("click", () => {
          state.reviewCategory = "all";
          state.reviewSearch = "";
          state.filterUnfamiliar = false;
          state.filterWrong = false;
          state.filterHasNotes = false;
          document.getElementById("review-search").value = "";
          document.querySelectorAll(".toggle-chip").forEach((c) => c.classList.remove("active"));
          state.reviewIndex = Math.max(0, BASE_DATA.findIndex((x) => x.id === sp.id));
          switchView("review");
        });
        cumEl.appendChild(row);
      });
    }

    if (!state.history.length) {
      histEl.innerHTML = `<div class="empty-state">尚無測驗紀錄。</div>`;
    } else {
      histEl.innerHTML = "";
      state.history.forEach((h) => {
        const row = document.createElement("div");
        row.className = "hist-row";
        row.innerHTML = `
          <div>
            <strong>${h.mode === "timed20" ? "⏱️ 20秒正式考" : "🧘 不計時"}</strong>
            <small style="color:var(--ink-muted)">(${h.answerType === "mc" ? "選擇" : "輸入"})</small>
            <div style="font-size:0.75rem;color:var(--ink-muted);">${escapeHTML(h.date)}</div>
          </div>
          <div style="text-align:right;">
            <div><strong>${h.correct}/${h.total}</strong> (${h.pct}%)</div>
            <small style="color:${h.wrongCount > 0 ? "var(--danger)" : "var(--success)"}">
              ${h.wrongCount > 0 ? `錯 ${h.wrongCount} 題` : "全對！"}
            </small>
          </div>
        `;
        histEl.appendChild(row);
      });
    }
  }

  document.getElementById("btn-quiz-all-wrong").addEventListener("click", () => {
    const wrongIds = Object.entries(state.mistakes)
      .filter(([, c]) => c > 0)
      .map(([id]) => id);
    if (!wrongIds.length) {
      alert("目前沒有歷史錯題紀錄！");
      return;
    }
    switchView("exam");
    startExamWithIds(wrongIds);
  });

  document.getElementById("btn-clear-mistakes").addEventListener("click", () => {
    if (!confirm("確定要清除所有歷史錯題統計與測驗紀錄？（筆記與不熟標記會保留）")) return;
    state.mistakes = {};
    state.history = [];
    saveJSON(LS_KEYS.mistakes, {});
    saveJSON(LS_KEYS.history, []);
    renderMistakesView();
  });

  // ==================== BACKUP EXPORT / IMPORT ====================
  document.getElementById("btn-export-data").addEventListener("click", () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      notes: state.notes,
      unfamiliar: state.unfamiliar,
      mistakes: state.mistakes,
      history: state.history,
      customPhotos: state.customPhotos,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `parasite_157_backup_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  });

  document.getElementById("input-import-data").addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const d = JSON.parse(ev.target.result);
        if (d.notes) state.notes = d.notes;
        if (d.unfamiliar) state.unfamiliar = d.unfamiliar;
        if (d.mistakes) state.mistakes = d.mistakes;
        if (d.history) state.history = d.history;
        if (d.customPhotos) state.customPhotos = d.customPhotos;
        saveJSON(LS_KEYS.notes, state.notes);
        saveJSON(LS_KEYS.unfamiliar, state.unfamiliar);
        saveJSON(LS_KEYS.mistakes, state.mistakes);
        saveJSON(LS_KEYS.history, state.history);
        saveJSON(LS_KEYS.customPhotos, state.customPhotos);
        alert("備份還原成功！");
        renderSingleReview();
        renderMistakesView();
      } catch (err) {
        alert("匯入失敗：" + err.message);
      }
    };
    reader.readAsText(file);
  });

  // ==================== KEYBOARD SHORTCUTS ====================
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (!lightbox.classList.contains("hidden")) closeLightbox();
      if (!jumpModal.classList.contains("hidden")) jumpModal.classList.add("hidden");
      return;
    }

    const activeTag = document.activeElement?.tagName;
    const isEditing = activeTag === "INPUT" || activeTag === "TEXTAREA" || activeTag === "SELECT";
    if (isEditing) return;

    if (state.view === "review") {
      if (e.key === "ArrowRight") { e.preventDefault(); stepReview(1); }
      if (e.key === "ArrowLeft") { e.preventDefault(); stepReview(-1); }
    } else if (state.view === "flashcard") {
      if (e.code === "Space") { e.preventDefault(); flipFlashcard(); }
      if (e.key === "ArrowRight") { e.preventDefault(); document.getElementById("fc-next").click(); }
      if (e.key === "ArrowLeft") { e.preventDefault(); document.getElementById("fc-prev").click(); }
    } else if (state.view === "exam" && state.exam?.running) {
      if (state.exam.answerType === "mc" && !state.exam.answered && ["1", "2", "3", "4"].includes(e.key)) {
        const btns = document.querySelectorAll("#exam-mc-box .mc-btn");
        if (btns[Number(e.key) - 1]) btns[Number(e.key) - 1].click();
      } else if (e.key === "Enter" && state.exam.answered && activeTag !== "BUTTON") {
        e.preventDefault();
        goNextQuestion();
      }
    }
  });

  // ==================== BOOT ====================
  function initializeApp() {
    if (!appInitialized) {
      initFlashcardControls();
      appInitialized = true;
    }
    updateGlobalCounts();
    renderSingleReview();
  }

  function showAuthGate(message = "", kind = "") {
    document.querySelector(".app-shell").classList.add("hidden");
    document.getElementById("auth-gate").classList.remove("hidden");
    document.getElementById("auth-signout").classList.add("hidden");
    const config = window.PARASITE_SUPABASE_CONFIG;
    if (config?.url && config?.anonKey) {
      setAuthStatus("雲端登入已就緒，請登入或建立帳號", "success");
    }
    if (message) setAuthMessage(message, kind);
  }

  function showAuthenticatedApp(user) {
    activeUser = user;
    document.getElementById("auth-gate").classList.add("hidden");
    document.querySelector(".app-shell").classList.remove("hidden");
    document.getElementById("auth-signout").classList.remove("hidden");
    setAuthStatus(`已登入：${user.email}`, "success");
    initializeApp();
  }

  async function activateUser(user) {
    const { data: row, error } = await supabaseClient
      .from(USER_DATA_TABLE)
      .select("study_data")
      .eq("user_id", user.id)
      .maybeSingle();
    if (error) throw error;

    let userData = row?.study_data || null;
    const cacheKey = `parasite_157_user_data_${user.id}`;
    if (!userData) {
      try {
        const cached = localStorage.getItem(cacheKey);
        userData = cached ? JSON.parse(cached) : null;
      } catch {
        userData = null;
      }
    }

    if (!userData) {
      const legacyData = getLegacyUserData();
      const migrationHandled = localStorage.getItem(LEGACY_MIGRATION_KEY);
      if (!migrationHandled && hasSavedUserData(legacyData)) {
        const importLegacy = confirm("發現此瀏覽器原有的複習紀錄，要匯入目前登入的帳號嗎？");
        if (importLegacy) userData = legacyData;
        localStorage.setItem(LEGACY_MIGRATION_KEY, user.id);
      }
    }

    applyUserData(userData || EMPTY_USER_DATA);
    activeUser = user;
    showAuthenticatedApp(user);
    if (!row?.study_data) {
      try {
        await saveUserDataToCloud();
      } catch (error) {
        setAuthStatus(`雲端初始化失敗，已保留本機快取：${error.message}`, "error");
      }
    } else {
      try {
        localStorage.setItem(cacheKey, JSON.stringify(getUserData()));
      } catch {
        setAuthStatus(`已登入：${user.email}（本機快取空間不足）`, "warning");
      }
    }
  }

  function bindAuthControls() {
    const form = document.getElementById("auth-form");
    const emailInput = document.getElementById("auth-email");
    const passwordInput = document.getElementById("auth-password");
    const loginButton = document.getElementById("auth-login");
    const signupButton = document.getElementById("auth-signup");
    const setBusy = (busy) => {
      loginButton.disabled = busy;
      signupButton.disabled = busy;
      document.getElementById("auth-reset").disabled = busy;
    };

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      setBusy(true);
      setAuthMessage("正在登入…");
      try {
        const { data, error } = await supabaseClient.auth.signInWithPassword({
          email: emailInput.value.trim(),
          password: passwordInput.value,
        });
        if (error) throw error;
        await activateUser(data.user);
      } catch (error) {
        setAuthMessage(`登入失敗：${error.message}`, "error");
      } finally {
        setBusy(false);
      }
    });

    signupButton.addEventListener("click", async () => {
      if (!form.reportValidity()) return;
      setBusy(true);
      setAuthMessage("正在建立帳號…");
      try {
        const { data, error } = await supabaseClient.auth.signUp({
          email: emailInput.value.trim(),
          password: passwordInput.value,
        });
        if (error) throw error;
        if (data.session && data.user) {
          await activateUser(data.user);
        } else {
          setAuthMessage("註冊成功！請先開啟 Email 中的確認連結，再回來登入。", "success");
        }
      } catch (error) {
        setAuthMessage(`建立帳號失敗：${error.message}`, "error");
      } finally {
        setBusy(false);
      }
    });

    document.getElementById("auth-reset").addEventListener("click", async () => {
      const email = emailInput.value.trim();
      if (!email) {
        setAuthMessage("請先輸入 Email，再按忘記密碼。", "error");
        emailInput.focus();
        return;
      }
      setBusy(true);
      try {
        const { error } = await supabaseClient.auth.resetPasswordForEmail(email, {
          redirectTo: window.location.origin + window.location.pathname,
        });
        if (error) throw error;
        setAuthMessage("如果這個 Email 已註冊，稍後會收到密碼重設信。", "success");
      } catch (error) {
        setAuthMessage(`無法寄送重設信：${error.message}`, "error");
      } finally {
        setBusy(false);
      }
    });

    document.getElementById("auth-signout").addEventListener("click", async () => {
      try {
        await flushCloudSave();
        const { error } = await supabaseClient.auth.signOut();
        if (error) throw error;
        activeUser = null;
        applyUserData(EMPTY_USER_DATA);
        showAuthGate("已登出。再次登入即可載入該帳號的紀錄。", "success");
      } catch (error) {
        setAuthStatus(`登出前同步失敗：${error.message}`, "error");
      }
    });

    supabaseClient.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") {
        activeUser = null;
        applyUserData(EMPTY_USER_DATA);
        showAuthGate("已登出。", "success");
      }
    });
  }

  async function boot() {
    const config = window.PARASITE_SUPABASE_CONFIG;
    const appShell = document.querySelector(".app-shell");
    if (!config?.url || !config?.anonKey) {
      showAuthGate("請完成 Supabase 設定後再註冊或登入。", "warning");
      document.getElementById("auth-setup-notice").classList.remove("hidden");
      document.getElementById("auth-email").disabled = true;
      document.getElementById("auth-password").disabled = true;
      document.getElementById("auth-login").disabled = true;
      document.getElementById("auth-signup").disabled = true;
      document.getElementById("auth-reset").disabled = true;
      const offlineButton = document.getElementById("auth-offline");
      offlineButton.classList.remove("hidden");
      offlineButton.addEventListener("click", () => {
        document.getElementById("auth-gate").classList.add("hidden");
        appShell.classList.remove("hidden");
        setAuthStatus("本機儲存 · 尚未設定雲端登入", "warning");
        initializeApp();
      });
      document.getElementById("auth-signout").classList.add("hidden");
      setAuthStatus("本機儲存 · 尚未設定雲端登入", "warning");
      return;
    }

    if (!window.supabase?.createClient) {
      showAuthGate("無法載入 Supabase 登入服務，請確認網路連線後重新整理。", "error");
      return;
    }

    try {
      supabaseClient = window.supabase.createClient(config.url, config.anonKey);
      bindAuthControls();
      const { data, error } = await supabaseClient.auth.getSession();
      if (error) throw error;
      if (data.session?.user) {
        await activateUser(data.session.user);
      } else {
        setAuthStatus("雲端登入已就緒，請登入或建立帳號", "success");
        showAuthGate();
      }
    } catch (error) {
      showAuthGate(`雲端初始化失敗：${error.message}`, "error");
    }
  }

  boot();
})();
