

(function () {
  if (window.upcartInitialized) return;
  window.upcartInitialized = true;
  const quickCartI18n = window.QuickCartI18n || {};
  const discountOffLabel = quickCartI18n.discountOffLabel || 'OFF';

  if (!window.__upcartCartAddDedupPatched) {
    window.__upcartCartAddDedupPatched = true;

    const originalFetch = window.fetch.bind(window);
    const pendingCartAdds = new Map();
    const recentCartAdds = new Map();
    const DUPLICATE_COOLDOWN_MS = 1200;

    function getRequestUrl(input) {
      return typeof input === "string" ? input : input?.url || "";
    }

    function isCartAddRequest(input, init) {
      const url = getRequestUrl(input);
      return /\/cart\/add(?:\.js)?(?:\?|$)/.test(url);
    }

    function normalizeRequestUrl(url) {
      try {
        const parsedUrl = new URL(url, window.location.origin);
        return parsedUrl.pathname.replace(/\.js$/, "");
      } catch (error) {
        return String(url || "").split("?")[0].replace(/\.js$/, "");
      }
    }

    function serializeEntries(entries) {
      return entries
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, value]) => `${key}=${value}`)
        .join("&");
    }

    function normalizeProperties(properties) {
      if (!properties || typeof properties !== "object") {
        return "";
      }

      return Object.keys(properties)
        .sort()
        .map((key) => `${key}:${String(properties[key])}`)
        .join(",");
    }

    function normalizeItemPayload(item) {
      return {
        id: String(item?.id ?? ""),
        quantity: String(item?.quantity ?? 1),
        sellingPlan: String(item?.selling_plan ?? ""),
        properties: normalizeProperties(item?.properties)
      };
    }

    function serializeCartAddPayload(items) {
      return items
        .map((item) => normalizeItemPayload(item))
        .sort((a, b) => {
          const left = `${a.id}:${a.quantity}:${a.sellingPlan}:${a.properties}`;
          const right = `${b.id}:${b.quantity}:${b.sellingPlan}:${b.properties}`;
          return left.localeCompare(right);
        })
        .map((item) => `id=${item.id}&quantity=${item.quantity}&selling_plan=${item.sellingPlan}&properties=${item.properties}`)
        .join("|");
    }

    function normalizeStructuredBody(body) {
      if (!body || typeof body !== "object") {
        return "";
      }

      if (Array.isArray(body.items) && body.items.length) {
        return serializeCartAddPayload(body.items);
      }

      if (body.id != null) {
        return serializeCartAddPayload([body]);
      }

      return "";
    }

    function normalizeEntryBody(entries) {
      const normalizedEntries = entries.map(([key, value]) => [
        String(key),
        value instanceof File ? value.name : String(value)
      ]);

      const itemMap = new Map();
      let singleItem = null;

      normalizedEntries.forEach(([key, value]) => {
        if (key === "id") {
          singleItem = singleItem || { properties: {} };
          singleItem.id = value;
          return;
        }

        if (key === "quantity") {
          singleItem = singleItem || { properties: {} };
          singleItem.quantity = value;
          return;
        }

        if (key === "selling_plan") {
          singleItem = singleItem || { properties: {} };
          singleItem.selling_plan = value;
          return;
        }

        const propertyMatch = key.match(/^properties\[(.+)\]$/);
        if (propertyMatch) {
          singleItem = singleItem || { properties: {} };
          singleItem.properties[propertyMatch[1]] = value;
          return;
        }

        const itemMatch = key.match(/^items\[(\d+)\]\[(id|quantity|selling_plan)\]$/);
        if (itemMatch) {
          const itemIndex = itemMatch[1];
          const itemKey = itemMatch[2];
          const item = itemMap.get(itemIndex) || { properties: {} };
          item[itemKey] = value;
          itemMap.set(itemIndex, item);
          return;
        }

        const itemPropertyMatch = key.match(/^items\[(\d+)\]\[properties\]\[(.+)\]$/);
        if (itemPropertyMatch) {
          const itemIndex = itemPropertyMatch[1];
          const propertyKey = itemPropertyMatch[2];
          const item = itemMap.get(itemIndex) || { properties: {} };
          item.properties[propertyKey] = value;
          itemMap.set(itemIndex, item);
        }
      });

      const structuredItems = Array.from(itemMap.values());
      if (singleItem?.id != null) {
        structuredItems.push(singleItem);
      }

      if (structuredItems.length) {
        return serializeCartAddPayload(structuredItems);
      }

      return serializeEntries(normalizedEntries);
    }

    function normalizeRequestBody(body) {
      if (!body) return "";

      if (body instanceof FormData) {
        return normalizeEntryBody(Array.from(body.entries()));
      }

      if (body instanceof URLSearchParams) {
        return normalizeEntryBody(Array.from(body.entries()));
      }

      if (typeof body === "string") {
        try {
          const parsed = JSON.parse(body);
          const normalizedParsedBody = normalizeStructuredBody(parsed);
          if (normalizedParsedBody) {
            return normalizedParsedBody;
          }
        } catch (e) { }

        const params = new URLSearchParams(body);
        if (Array.from(params.keys()).length) {
          return normalizeEntryBody(Array.from(params.entries()));
        }

        return body;
      }

      const normalizedObjectBody = normalizeStructuredBody(body);
      if (normalizedObjectBody) {
        return normalizedObjectBody;
      }

      return String(body);
    }

    function getCartAddKey(input, init) {
      const url = normalizeRequestUrl(getRequestUrl(input));
      const method = (init?.method || (typeof input !== "string" ? input?.method : "") || "GET").toUpperCase();
      const body = normalizeRequestBody(init?.body);
      return `${method}:${url}:${body}`;
    }

    window.fetch = function (...args) {
      const [input, init] = args;

      if (!isCartAddRequest(input, init)) {
        return originalFetch(...args);
      }

      const key = getCartAddKey(input, init);
      const now = Date.now();
      const recentEntry = recentCartAdds.get(key);

      if (recentEntry && now - recentEntry.timestamp < DUPLICATE_COOLDOWN_MS) {
        return recentEntry.responsePromise.then((response) => response.clone());
      }

      const pendingEntry = pendingCartAdds.get(key);
      if (pendingEntry) {
        return pendingEntry.responsePromise.then((response) => response.clone());
      }

      const fetchPromise = originalFetch(...args);
      const responsePromise = fetchPromise.then((response) => response.clone());

      pendingCartAdds.set(key, { responsePromise });

      return fetchPromise.finally(() => {
        pendingCartAdds.delete(key);
        recentCartAdds.set(key, {
          timestamp: Date.now(),
          responsePromise
        });

        setTimeout(() => {
          const activeRecentEntry = recentCartAdds.get(key);
          if (activeRecentEntry && activeRecentEntry.responsePromise === responsePromise) {
            recentCartAdds.delete(key);
          }
        }, DUPLICATE_COOLDOWN_MS);
      });
    };
  }

  // console.log("Upcart: Progressbar + Upsell products initialize...");
  function loadCDNScript(url, callback) {
    const script = document.createElement('script');
    script.src = url;
    script.async = true;
    if (callback) {
      script.onload = callback;
    }

    document.body.appendChild(script);
  }

  loadCDNScript('https://cdn.jsdelivr.net/npm/@hiseb/confetti@2.1.0/dist/confetti.min.js', function () {
    // console.log('confetti loaded successfully!'); 
  });



  function triggerPartyPopper() {

    function fireConfettiFromDrawerBottom(drawerSelector) {
      const drawer = document.querySelector(drawerSelector);
      if (!drawer || typeof window.confetti !== "function") return;

      const rect = drawer.getBoundingClientRect();

      window.confetti({
        position: {
          x: rect.right - 250,   // center of drawer
          y: rect.bottom - 150               // bottom edge of drawer
        },
        count: 200,
        size: 1,
        velocity: 260,   // strong upward blast
        fade: false
      });
    }
    setTimeout(() => {
      fireConfettiFromDrawerBottom('#CartDrawerPremium');
    }, 1000);
  }


  /* ============ UTIL: CURRENCY ============ */
  function convertToCurrency(price, currencyCode) {
    let formatted = new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency: currencyCode
    }).format(price);
    // Replace Rs. with ₹ symbol
    return formatted.replace(/Rs\.?/g, "₹");
  }

  /* ============ MINI CART PANEL TOGGLE ============ */
  const dsBtn = document.querySelector("#ds-checkout-btn");
  const dsPanel = document.querySelector(".mini-cart-order-summary-content");
  if (dsBtn && dsPanel) {
    dsBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      dsPanel.classList.toggle("active");
      dsBtn.classList.toggle("active");
    });
  }

  // Summary close button
  const summaryCloseBtn = document.querySelector("[data-close-summary]");
  if (summaryCloseBtn && dsPanel && dsBtn) {
    summaryCloseBtn.addEventListener("click", () => {
      dsPanel.classList.remove("active");
      dsBtn.classList.remove("active");
    });
  }

  // Close bill summary when clicking outside
  document.addEventListener("click", function (e) {
    if (dsPanel && dsPanel.classList.contains("active")) {
      const isClickInsidePanel = dsPanel.contains(e.target);
      const isClickOnBtn = dsBtn && dsBtn.contains(e.target);
      if (!isClickInsidePanel && !isClickOnBtn) {
        dsPanel.classList.remove("active");
        if (dsBtn) dsBtn.classList.remove("active");
      }
    }
  });

  /* ============ CORE CART DRAWER ============ */
  const drawer = document.getElementById("CartDrawerPremium");
  if (!drawer) {
    console.warn("CartDrawerPremium not found");
    return;
  }

  // Ensure cart drawer is always a direct child of body to prevent positioning issues
  // Some themes place app blocks inside main/footer/sections, which can break position:fixed
  function ensureDrawerAtBodyLevel() {
    const drawer = document.getElementById("CartDrawerPremium");
    if (!drawer) return false;

    // Check if drawer is not a direct child of body (could be inside main, section, footer, etc.)
    if (drawer.parentElement !== document.body) {
      const parent = drawer.parentElement;
      const parentTag = parent?.tagName || parent?.className || "unknown";
      // Move drawer to body to ensure fixed positioning works correctly
      document.body.appendChild(drawer);

      // console.log("CartDrawerPremium moved from", parentTag, "to document.body for proper positioning");

      return true;
    }
    return false;
  }

  // Run immediately
  ensureDrawerAtBodyLevel();

  // Also run after DOM is fully loaded in case drawer is added dynamically
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', ensureDrawerAtBodyLevel);
  }

  // Run after short delays to catch any late DOM manipulations
  setTimeout(ensureDrawerAtBodyLevel, 100);
  setTimeout(ensureDrawerAtBodyLevel, 500);
  setTimeout(ensureDrawerAtBodyLevel, 1000);

  // Use MutationObserver to watch for drawer being moved or added to wrong parent
  const observer = new MutationObserver(function (mutations) {
    mutations.forEach(function (mutation) {
      if (mutation.type === 'childList') {
        // Check if drawer was added to a node
        mutation.addedNodes.forEach(function (node) {
          if (node.nodeType === 1 && (node.id === 'CartDrawerPremium' || node.querySelector && node.querySelector('#CartDrawerPremium'))) {
            setTimeout(ensureDrawerAtBodyLevel, 50);
          }
        });
        // Check if drawer was moved
        if (drawer && drawer.parentElement !== document.body) {
          ensureDrawerAtBodyLevel();
        }
      }
    });
  });

  // Observe body for changes
  observer.observe(document.body, {
    childList: true,
    subtree: true
  });

  const openClass = drawer.dataset.openClass || "cdp-open";
  const linesRoot = drawer.querySelector("[data-lines]");
  const cartPanel = drawer.querySelector("[data-cdp-panel]");
  const cartCountEl = drawer.querySelector("[data-cart-count]");
  const subtotalEl = drawer.querySelector("[data-subtotal]");
  const totalEls = drawer.querySelectorAll("[data-total]");
  const offersRoot = drawer.querySelector("[data-offers]");

  // A private cart property identifies automatic gifts. This prevents a
  // customer-added copy of the same product from being treated as a gift.
  const FREE_GIFT_PROPERTY = "_quickcart_free_gift";

  function normaliseGiftHandle(handle) {
    return String(handle || "").trim().toLowerCase();
  }

  function isManagedFreeGift(item) {
    return String(item?.properties?.[FREE_GIFT_PROPERTY] || "").toLowerCase() === "true";
  }


  function lockBodyScroll() {
    // Prevent double-adding the lock
    if (document.body.classList.contains("drawer-open")) return;

    const scrollBarWidth = window.innerWidth - document.documentElement.clientWidth;

    document.body.classList.add("drawer-open");
    document.documentElement.style.overflow = "hidden";
    document.body.style.overflow = "hidden";

    // prevent layout shift caused by hidden scrollbar
    if (scrollBarWidth > 0) {
      document.documentElement.style.paddingRight = scrollBarWidth + "px";
      document.body.style.paddingRight = scrollBarWidth + "px";
    }

  }

  function unlockBodyScroll() {
    document.body.classList.remove("drawer-open");

    document.documentElement.style.overflow = "";
    document.body.style.overflow = "";

    // reset padding
    document.documentElement.style.paddingRight = "";
    document.body.style.paddingRight = "";


  }



  function openDrawer() {
    // Show loader briefly when opening drawer
    if (window.upcart_loader) window.upcart_loader(true);

    drawer.classList.add(openClass);
    drawer.setAttribute("aria-hidden", "false");
    refreshUI().finally(() => {
      // Hide loader after drawer opens and UI refreshes
      if (window.upcart_loader) window.upcart_loader(false);
    });
    lockBodyScroll();
  }

  function closeDrawer() {
    drawer.classList.remove(openClass);
    drawer.setAttribute("aria-hidden", "true");
    unlockBodyScroll();
  }

  drawer.querySelectorAll("[data-close]").forEach((el) =>
    el.addEventListener("click", closeDrawer)
  );

  /* ============ VERTICAL UPSELL SCROLLER ============ */
  const vSlider = drawer.querySelector("[data-v-slider]");
  if (vSlider) {
    const track = vSlider.querySelector(".cdp-v-track");
    drawer
      .querySelector("[data-v-prev]")
      ?.addEventListener("click", () =>
        track.scrollBy({ top: -120, behavior: "smooth" })
      );
    drawer
      .querySelector("[data-v-next]")
      ?.addEventListener("click", () =>
        track.scrollBy({ top: 120, behavior: "smooth" })
      );
  }

  /* ============ ANNOUNCEMENT MARQUEE ============ */
  const marq = drawer.querySelector("[data-announce-track]");
  if (marq) {
    marq.addEventListener("mouseenter", () => {
      marq.style.animationPlayState = "paused";
    });
    marq.addEventListener("mouseleave", () => {
      marq.style.animationPlayState = "running";
    });
  }

  /* ============ COUNTDOWN TIMER ============ */
  const tRoot = drawer.querySelector("[data-countdown]");
  if (tRoot) {
    const mins = parseInt(tRoot.getAttribute("data-countdown-mins") || "15", 10);
    const label = tRoot.querySelector("[data-countdown-time]");
    const KEY = "cdp_countdown_deadline";
    let deadline = parseInt(localStorage.getItem(KEY) || "0", 10);
    const now = Date.now();
    if (!deadline || deadline < now) {
      deadline = now + mins * 60 * 1000;
      localStorage.setItem(KEY, String(deadline));
    }
    const tick = () => {
      const diff = deadline - Date.now();
      if (diff <= 0) {
        label.textContent = "00:00";
        return;
      }
      const m = Math.floor(diff / 60000);
      const s = Math.floor((diff % 60000) / 1000);
      label.textContent =
        (m < 10 ? "0" : "") +
        m +
        ":" +
        (s < 10 ? "0" : "") +
        s;
      requestAnimationFrame(tick);
    };
    tick();
  }

  /* ============ AJAX HELPERS ============ */
  const fmtMoney = (cents) => {
    try {
      const moneyFormat = drawer.getAttribute("data-money-format") || "${{amount}}";
      const currencyCode = drawer.getAttribute("data-currency") || undefined;
      const safeCents = isFinite(cents) ? cents : 0;
      let result;

      if (window.Shopify && typeof window.Shopify.formatMoney === "function") {
        result = window.Shopify.formatMoney(safeCents, moneyFormat);
      } else {
        const amount = safeCents / 100;
        result = amount.toLocaleString(undefined, {
          style: currencyCode ? "currency" : "decimal",
          currency: currencyCode,
          minimumFractionDigits: 2,
          maximumFractionDigits: 2
        });
      }
      // Replace Rs. with ₹ symbol
      return result.replace(/Rs\.?/g, "₹");
    } catch (e) {
      return ((cents || 0) / 100).toFixed(2);
    }
  };

  const fetchCart = () =>
    fetch("/cart.js", {
      headers: { Accept: "application/json", "Cache-Control": "no-cache" },
      credentials: "same-origin",
      cache: "no-store"
    }).then((r) => r.json());

  const changeQty = (key, quantity) => {
    // Show loader when changing quantity
    if (window.upcart_loader) window.upcart_loader(true);

    return fetch("/cart/change.js", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ id: key, quantity }),
      credentials: "same-origin"
    }).then((r) => r.json()).finally(() => {
      // Hide loader after quantity change completes
      if (window.upcart_loader) window.upcart_loader(false);
    });
  };

  const addVariantFD = (variantId, quantity = 1, extra = {}) => {
    // Show loader when adding variant
    if (window.upcart_loader) window.upcart_loader(true);

    const fd = new FormData();
    fd.append("id", String(variantId));
    fd.append("quantity", String(quantity));
    if (extra && extra.properties) {
      Object.keys(extra.properties).forEach((k) => {
        fd.append(`properties[${k}]`, String(extra.properties[k]));
      });
    }
    if (extra && extra.selling_plan) {
      fd.append("selling_plan", String(extra.selling_plan));
    }
    return fetch("/cart/add.js", {
      method: "POST",
      body: fd,
      headers: { Accept: "application/json" },
      credentials: "same-origin"
    }).then((r) => r.json()).finally(() => {
      // Hide loader after add completes
      if (window.upcart_loader) window.upcart_loader(false);
    });
  };

  /* ============ PRODUCT DATA CACHE (for compare_at_price) ============ */
  const productDataCache = {};

  async function fetchProductCompareData(cart) {
    if (!cart.items || cart.items.length === 0) return;
    const uniqueHandles = [...new Set(cart.items.map(item => item.handle).filter(Boolean))];
    const newHandles = uniqueHandles.filter(h => !productDataCache[h]);
    if (newHandles.length === 0) return;

    await Promise.all(newHandles.map(async (handle) => {
      try {
        const res = await fetch(`/products/${handle}.js`, {
          headers: { Accept: "application/json" }
        });
        const data = await res.json();
        productDataCache[handle] = data;
      } catch (e) {
        console.log("Error fetching product data for", handle, e.message);
      }
    }));
  }

  function getCompareAtPrice(item) {
    const productData = productDataCache[item.handle];
    if (!productData) return null;
    const variant = productData.variants.find(v => v.id === item.variant_id);
    if (!variant || !variant.compare_at_price) return null;
    // compare_at_price is in cents from /products/{handle}.js
    return variant.compare_at_price;
  }

  /* ============ RENDERING ============ */
  function truncate(str, n = 30) {
    if (!str) return "";
    return str.length > n ? str.slice(0, n) + "…" : str;
  }

  function escapeHtml(text) {
    if (text == null) return '';
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
  }

  const renderLines = (cart) => {
    if (!linesRoot) return;
    if (!cart.items || cart.items.length === 0) {
      linesRoot.innerHTML = '<img width="80px" height="80px" class="empty-cart-img" style="width: 80px; height: 80px; display: block;" src="https://cdn.shopify.com/s/files/1/0796/7847/2226/files/289-2892204_your-cart-is-empty-empty-cart-icon-png_1.png" alt="Empty Cart"><div class="cdp-empty-msg">Your cart is empty.</div>';
      return;
    }
    linesRoot.innerHTML = cart.items
      .map(
        (item) => {
          // Check if this item is the free gift product
          const isFreeGift = isManagedFreeGift(item);

          return `
      <article class="cdp-line" data-line-key="${item.key}" ${isFreeGift ? 'data-free-gift="true"' : ''}>
        <div ss class="cdp-line-media">
          ${(() => {
              const compareAt = getCompareAtPrice(item);
              if (compareAt && compareAt > item.price) {
                const discountPct = Math.round(((compareAt - item.price) / compareAt) * 100);
                return `<span class="discount-badge">
                <span class="discount-badge-text">${discountPct}% <span>${escapeHtml(discountOffLabel)}</span></span>
                <img src="https://cdn.shopify.com/extensions/019d4e63-bdb6-722d-831a-e798e137ea08/shiprocket-smart-cart-211/assets/discount_badge.svg">
              </span>`;
              }
              return '';
            })()}
          
          <img src="${item.image ? item.image.replace(/\.(jpg|png|jpeg)/, "_140x.$1") : ""
            }" alt="${item.product_title}" width="90" height="90" loading="lazy">
        </div>
        <div class="cdp-line-info">
          <div class="cdp-line-title">
            <a href="/products/${item.handle || ''}" class="cart-item-title" style="text-decoration: none; color: inherit; cursor: pointer; display: inline-block;">${truncate(item.product_title, 35)}</a>
            ${isFreeGift ? '<span class="free-gift-badge" style="display: inline-block; margin-left: 8px; padding: 2px 8px; background: #e8f5e9; color: #2e7d32; border-radius: 12px; font-size: 11px; font-weight: 600;">FREE GIFT</span>' : ''}
          </div>
          <div class="cdp-line-top">
            <span class="cart-item-variant-title">
              ${item.variant_title && item.variant_title !== "Default Title"
              ? `<span class="cdp-line-variant">${item.variant_title}</span>`
              : ""
            }
              ${item.properties && (Array.isArray(item.properties) ? item.properties.length > 0 : Object.keys(item.properties).length > 0)
              ? (() => {
                const props = [];
                let propertiesToProcess = [];

                // Handle both array and object formats
                if (Array.isArray(item.properties)) {
                  // Array format: [{ name: "Key", value: "Value" }, ...]
                  propertiesToProcess = item.properties.map(p => [p.name || p.first || '', p.value || p.last || '']);
                } else {
                  // Object format: { "Key": "Value", ... }
                  propertiesToProcess = Object.entries(item.properties);
                }

                for (const [key, value] of propertiesToProcess) {
                  // Skip hidden properties (starting with _) and empty values
                  if (key && !key.startsWith('_') && value !== null && value !== undefined && value !== '') {
                    const isFile = typeof value === 'string' && value.includes('/uploads/');
                    props.push(`
                            <div class="cdp-line-property">
                              <span class="cdp-property-name">${escapeHtml(key)}:</span>
                              <span class="cdp-property-value">
                                ${isFile ? `<a href="${escapeHtml(value)}" target="_blank">${escapeHtml(value.split('/').pop())}</a>` : escapeHtml(String(value))}
                              </span>
                            </div>
                          `);
                  }
                }
                return props.length > 0 ? `<div class="cdp-line-properties">${props.join('')}</div>` : '';
              })()
              : ''
            }
              <span class="cdp-line-prices">
                <span class="cdp-line-final">${isFreeGift ? 'FREE' : fmtMoney(item.final_line_price)}</span>
                ${(() => {
              if (isFreeGift) return '';
              // Case 1: Discount applied (original_line_price > final_line_price)
              if (item.original_line_price > item.final_line_price) {
                return `<span class="cdp-line-compare">${fmtMoney(item.original_line_price)}</span>`;
              }
              // Case 2: Product has compare_at_price set on variant
              const compareAt = getCompareAtPrice(item);
              if (compareAt && compareAt > item.price) {
                return `<span class="cdp-line-compare">${fmtMoney(compareAt * item.quantity)}</span>`;
              }
              return '';
            })()
            }
              </span>  ${item.discounts?.length && !isFreeGift
              ? `<span class="discount" style="display:inline-flex; align-items:center; gap:4px;  letter-spacing: .4px;   font-weight: 100; padding:3px 6px; border-radius:4px; font-size:12px; font-weight:600; background:#197935; color:#fff; vertical-align: text-top;"><svg width="14" height="14" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg" class="xb-fill-current"><path fill-rule="evenodd" clip-rule="evenodd" d="M9.32921 2.18655C8.80696 1.04894 7.19044 1.04894 6.66819 2.18655C6.34869 2.88251 5.54682 3.21466 4.82877 2.94846C3.65507 2.51334 2.51203 3.65639 2.94715 4.83009C3.21335 5.54813 2.8812 6.35 2.18524 6.6695C1.04763 7.19175 1.04763 8.80827 2.18524 9.33052C2.8812 9.65002 3.21335 10.4519 2.94715 11.1699C2.51203 12.3436 3.65507 13.4867 4.82877 13.0516C5.54682 12.7854 6.34869 13.1175 6.66819 13.8135C7.19044 14.9511 8.80696 14.9511 9.32921 13.8135C9.64871 13.1175 10.4506 12.7854 11.1686 13.0516C12.3423 13.4867 13.4854 12.3436 13.0502 11.1699C12.784 10.4519 13.1162 9.65002 13.8122 9.33052C14.9498 8.80827 14.9498 7.19175 13.8122 6.6695C13.1162 6.35 12.784 5.54813 13.0502 4.83009C13.4854 3.65639 12.3423 2.51334 11.1686 2.94846C10.4506 3.21466 9.64871 2.88251 9.32921 2.18655ZM7.12753 6.47547C7.12753 6.9566 6.7375 7.34663 6.25636 7.34663C5.77523 7.34663 5.3852 6.9566 5.3852 6.47547C5.3852 5.99433 5.77523 5.6043 6.25636 5.6043C6.7375 5.6043 7.12753 5.99433 7.12753 6.47547ZM10.203 6.93747L6.71837 10.4221C6.46321 10.6773 6.04952 10.6773 5.79436 10.4221C5.5392 10.167 5.5392 9.75329 5.79436 9.49813L9.27903 6.01346C9.53419 5.7583 9.94788 5.7583 10.203 6.01346C10.4582 6.26862 10.4582 6.68231 10.203 6.93747ZM10.6122 9.96014C10.6122 10.4413 10.2222 10.8313 9.74103 10.8313C9.2599 10.8313 8.86987 10.4413 8.86987 9.96014C8.86987 9.479 9.2599 9.08897 9.74103 9.08897C10.2222 9.08897 10.6122 9.479 10.6122 9.96014Z" fill="white"></path></svg> ${item.discounts[0]?.title || ""}</span>`
              : ""
            }
            </span>
            <div class="cdp-line-bottom">
              <div class="cdp-qty" data-qty-wrap ${isFreeGift ? 'style="opacity: 0.5; pointer-events: none;"' : ''}>
                <button class="cdp-qty-btn" data-qty-down ${isFreeGift ? 'disabled style="cursor: not-allowed;"' : ''}>-</button>
                <input class="cdp-qty-input" type="number" min="0" value="${item.quantity
            }" data-qty ${isFreeGift ? 'readonly disabled style="cursor: not-allowed;"' : ''}>
                <button class="cdp-qty-btn" data-qty-up ${isFreeGift ? 'disabled style="cursor: not-allowed;"' : ''}>+</button>
              </div>
              <button class="cdp-line-remove" data-remove="${item.key}" aria-label="Remove" ${isFreeGift ? 'disabled style="opacity: 0.5; cursor: not-allowed; pointer-events: none;"' : ''}><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path><line x1="10" y1="11" x2="10" y2="17"></line><line x1="14" y1="11" x2="14" y2="17"></line></svg></button>
            </div>
          </div>
        </div>
      </article>
    `;
        }
      )
      .join("");
  };

  const renderTotals = (cart) => {
    if (cartCountEl) cartCountEl.textContent = `(${cart.item_count || 0})`;

    if (cart.item_count == 0) {
      cartPanel.classList.add("cart-empty");
    } else {
      cartPanel.classList.remove("cart-empty");
    }

    const sumLines = (items) =>
      Array.isArray(items)
        ? items.reduce((a, it) => a + (Number(it.final_line_price) || 0), 0)
        : 0;

    const itemsSum = sumLines(cart.items);

    // original_total_price is subtotal before discounts
    const subtotalCents =
      isFinite(cart.original_total_price) && cart.original_total_price > 0
        ? cart.original_total_price
        : (isFinite(cart.items_subtotal_price) && cart.items_subtotal_price > 0 ? cart.items_subtotal_price : itemsSum);

    const totalCents =
      isFinite(cart.total_price) && cart.total_price > 0
        ? cart.total_price
        : subtotalCents;

    if (subtotalEl) subtotalEl.textContent = fmtMoney(subtotalCents);
    if (totalEls.length) {
      totalEls.forEach(el => el.textContent = fmtMoney(totalCents));
    }

    // Bill summary: MRP total (sum of compare_at_price * qty, or original_line_price if no compare_at)
    let mrpTotalCents = 0;
    if (Array.isArray(cart.items)) {
      cart.items.forEach(item => {
        const compareAt = getCompareAtPrice(item);
        if (compareAt && compareAt > item.price) {
          mrpTotalCents += compareAt * item.quantity;
        } else {
          mrpTotalCents += item.original_line_price || item.price * item.quantity;
        }
      });
    }
    const mrpRow = drawer.querySelector("[data-mrp-row]");
    const mrpTotalEl = drawer.querySelector("[data-mrp-total]");
    if (mrpRow && mrpTotalEl) {
      if (mrpTotalCents > subtotalCents) {
        mrpTotalEl.textContent = fmtMoney(mrpTotalCents);
        mrpRow.style.display = "flex";
      } else {
        mrpRow.style.display = "none";
      }
    }

    // Bill summary: subtotal display 
    const billSubtotalEl = drawer.querySelector(".bill-subtotal-row [data-subtotal]");
    if (billSubtotalEl) {
      billSubtotalEl.textContent = fmtMoney(subtotalCents);
    }



    // Bill summary: grand total 
    const billGrandTotalEl = drawer.querySelector(".bill-grandtotal-row [data-total]");
    if (billGrandTotalEl) {
      billGrandTotalEl.textContent = fmtMoney(totalCents);
    }

    if (offersRoot) {
      if (cart.total_discount && cart.total_discount > 0) {
        offersRoot.innerHTML = `
          <div class="cdp-offer-row">
            <span class="cdp-offer-chip">Offer</span>
            <span class="cdp-offer-text">Discounts applied</span>
            <span class="cdp-offer-val">-${fmtMoney(cart.total_discount)}</span>
          </div>`;
      } else {
        offersRoot.innerHTML = "";
      }
    }
  };

  /* ============ FREE GIFT LOGIC (STRICT) ============ */
  async function getVariantIdByHandle(handle) {
    try {
      const response = await fetch(`/products/${handle}.js`, {
        method: "GET",
        headers: { Accept: "application/json" }
      });
      const productData = await response.json();
      return productData?.variants?.[0]?.id || null;
    } catch (error) {
      console.log("Error fetching product by handle:", error.message);
      return null;
    }
  }

  function getQualifyingGiftItems(cart) {
    // Only exclude gift lines created by this extension. A normal cart line
    // that happens to be the same product remains a valid trigger/count.
    return (cart?.items || []).filter((item) => !isManagedFreeGift(item));
  }

  function cartQualifiesForGift(cart, condition) {
    const rule = condition || { type: "order_value", minimumSpend: 0 };
    const items = getQualifyingGiftItems(cart);
    const type = rule.type || "order_value";

    if (type === "order_value") {
      const subtotal = items.reduce((total, item) => total + Number(item.final_line_price || 0), 0) / 100;
      return Number(rule.minimumSpend || 0) > 0 && subtotal >= Number(rule.minimumSpend);
    }
    if (type === "specific_product") {
      const productHandle = rule.product?.handle;
      return Boolean(productHandle) && items.some((item) => (
        normaliseGiftHandle(item.handle) === normaliseGiftHandle(productHandle)
      ));
    }
    if (type === "quantity") {
      const quantity = items.reduce((total, item) => total + Number(item.quantity || 0), 0);
      return Number(rule.minimumQuantity || 0) > 0 && quantity >= Number(rule.minimumQuantity);
    }
    return false;
  }

  async function handleFreeGift(cart) {
    try {
      // Use data-shop (permanent domain) instead of shop-url (custom domain) for API calls
      // data-shop contains the .myshopify.com domain which matches what's stored in database
      const shop_domain = drawer.getAttribute("data-shop") || drawer.getAttribute("shop-url");
      if (!shop_domain) return;
      const remove_protocol = shop_domain.replace(/^https?:\/\//, "");

      const freegift_api_url = `https://quickcart-vf8k.onrender.com/app/api/giftproduct?shop=${remove_protocol}`;
      const response = await fetch(freegift_api_url, {
        method: "GET",
        headers: {
          "Content-Type": "application/json",
          "X-Shopify-Shop-Domain": remove_protocol,
          Accept: "application/json"
        }
      });

      const savedConfiguration = (await response.json())?.data;
      const legacyRule = savedConfiguration?.selectedProduct?.handle
        ? [{
          selectedProduct: savedConfiguration.selectedProduct,
          condition: savedConfiguration.condition || {
            type: "order_value",
            minimumSpend: Number(savedConfiguration.price || 0),
          },
        }]
        : [];
      const configuredRules = Array.isArray(savedConfiguration?.rules) && savedConfiguration.rules.length
        ? savedConfiguration.rules
        : legacyRule;
      const activeRules = configuredRules.filter((rule) => rule?.selectedProduct?.handle);
      const rulesToApply = savedConfiguration?.onlyHighestQualifyingGift
        ? activeRules.filter((rule) => cartQualifiesForGift(cart, rule.condition)).slice(-1)
        : activeRules;

      const rulesByGiftHandle = new Map();
      if (savedConfiguration?.enabled) {
        rulesToApply.forEach((rule) => {
          const handle = normaliseGiftHandle(rule.selectedProduct.handle);
          rulesByGiftHandle.set(handle, [...(rulesByGiftHandle.get(handle) || []), rule]);
        });
      }

      const managedGiftLines = (cart?.items || []).filter(isManagedFreeGift);

      // Remove gifts whose feature/rule was disabled or deleted. This always
      // runs before additions so a stale gift cannot keep a cart qualified.
      const staleGiftLine = managedGiftLines.find((item) => (
        !rulesByGiftHandle.has(normaliseGiftHandle(item.handle))
      ));
      if (staleGiftLine) {
        await fetch("/cart/change.js", {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({ id: staleGiftLine.key, quantity: 0 })
        });
        await refreshUI();
        return;
      }

      if (!savedConfiguration?.enabled || !activeRules.length) return;

      for (const [giftHandle, giftRules] of rulesByGiftHandle) {
        const giftLines = managedGiftLines.filter((item) => (
          normaliseGiftHandle(item.handle) === giftHandle
        ));
        const freeGiftItem = giftLines[0];
        const qualifiesForGift = giftRules.some((rule) => (
          cartQualifiesForGift(cart, rule.condition)
        ));

        if (!qualifiesForGift && freeGiftItem) {
          await fetch("/cart/change.js", {
            method: "POST",
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({ id: freeGiftItem.key, quantity: 0 })
          });
          await refreshUI();
          return;
        }

        // A line with the same properties is normally merged by Shopify, but
        // clean up any legacy duplicate before continuing with other rules.
        const duplicateGiftLine = giftLines.slice(1).find(Boolean);
        if (duplicateGiftLine) {
          await fetch("/cart/change.js", {
            method: "POST",
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({ id: duplicateGiftLine.key, quantity: 0 })
          });
          await refreshUI();
          return;
        }

        if (!qualifiesForGift || freeGiftItem?.quantity === 1) continue;

        if (freeGiftItem) {
          await fetch("/cart/change.js", {
            method: "POST",
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({ id: freeGiftItem.key, quantity: 1 })
          });
          await refreshUI();
          return;
        }

        const variantId = await getVariantIdByHandle(giftHandle);
        if (!variantId) continue;
        const addResponse = await fetch("/cart/add.js", {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({
            id: variantId,
            quantity: 1,
            properties: { [FREE_GIFT_PROPERTY]: "true" }
          })
        }).then((res) => res.json());
        await refreshUI();
        triggerPartyPopper();
        document.dispatchEvent(new CustomEvent("cart:updated", { detail: addResponse }));
        if (typeof window.updateCartDrawer === "function") window.updateCartDrawer();
        return;
      }
    } catch (error) {
      console.log("Error in handleFreeGift:", error.message);
    }
  }

  /* ============ CART LEVEL DISCOUNT ROW ============ */
  function handleCartDiscountRow(cart) {
    try {
      const target = drawer.querySelector("[data-discount-wrapper]");
      if (!target) return;

      const discountRows = [];
      const pushRow = (label, amount, className = "") => {
        const cents = Number(amount) || 0;
        if (cents <= 0) return;
        const rowClass = ["discount-applied-at-cartdrawer", className].filter(Boolean).join(" ");
        discountRows.push(`
          <p class="${rowClass}">
            <span>${escapeHtml(label)}</span>
            <span class="discounted-value">-${fmtMoney(cents)}</span>
          </p>
        `);
      };

      const subtotalCents =
        isFinite(cart?.original_total_price) && cart.original_total_price > 0
          ? cart.original_total_price
          : (isFinite(cart?.items_subtotal_price) && cart.items_subtotal_price > 0 ? cart.items_subtotal_price : 0);

      let mrpTotalCents = 0;
      (cart?.items || []).forEach((item) => {
        const compareAt = getCompareAtPrice(item);
        if (compareAt && compareAt > item.price) {
          mrpTotalCents += compareAt * item.quantity;
        } else {
          mrpTotalCents += item.original_line_price || item.price * item.quantity;
        }
      });

      if (mrpTotalCents > subtotalCents) {
        pushRow("Discount on MRP", mrpTotalCents - subtotalCents, "discount-breakdown-mrp");
      }

      const discountMap = new Map();
      const addDiscountAmount = (title, amount) => {
        const cents = Number(amount) || 0;
        if (!cents) return;
        const safeTitle = String(title || "").trim() || "Discount applied";
        discountMap.set(safeTitle, (discountMap.get(safeTitle) || 0) + cents);
      };

      (cart?.cart_level_discount_applications || []).forEach((discount) => {
        addDiscountAmount(discount?.title, discount?.total_allocated_amount);
      });

      (cart?.items || []).forEach((item) => {
        (item?.line_level_discount_allocations || []).forEach((discount) => {
          addDiscountAmount(discount?.discount_application?.title, discount?.amount);
        });
      });

      discountMap.forEach((amount, title) => {
        pushRow(`Auto discount (${title})`, amount, "discount-breakdown-auto");
      });

      if (discountRows.length > 0) {
        target.innerHTML = discountRows.join("");
        target.style.display = "block";
      } else {
        target.innerHTML = "";
        target.style.display = "none";
      }
    } catch (e) {
      console.log("Error in handleCartDiscountRow:", e.message);
    }
  }

  /* ============ MAIN REFRESH ============ */
  const refreshUI = () => {
    // Show loader when refreshing cart
    if (window.upcart_loader) window.upcart_loader(true);

    return fetchCart().then(async (cart) => {
      // Fetch product data for compare_at_price before rendering
      await fetchProductCompareData(cart);
      renderLines(cart);
      renderTotals(cart);
      handleCartDiscountRow(cart);
      await handleFreeGift(cart);
    }).finally(() => {
      // Hide loader after refresh completes
      if (window.upcart_loader) window.upcart_loader(false);
    });
  };

  // initial totals and hide upsell cards for products already in cart
  fetchCart().then((cart) => {
    renderTotals(cart);
    handleCartDiscountRow(cart);
    // hideUpsellCardsInCart(cart);
  });

  /* ============ LINE CONTROLS ============ */
  drawer.addEventListener("click", function (e) {
    const down = e.target.closest("[data-qty-down]");
    const up = e.target.closest("[data-qty-up]");
    const rem = e.target.closest("[data-remove]");

    if (down || up) {
      const line = e.target.closest(".cdp-line");
      const key = line?.getAttribute("data-line-key");
      const input = line?.querySelector("[data-qty]");
      if (!key || !input) return;

      // Prevent quantity changes for free gift items
      if (line?.hasAttribute("data-free-gift")) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }

      const curr = parseInt(input.value || "1", 10);
      const next = Math.max(0, curr + (down ? -1 : 1));
      changeQty(key, next).then(refreshUI);
      e.preventDefault();
      return;
    }

    if (rem) {
      const line = rem.closest(".cdp-line");
      // Prevent removal of free gift items
      if (line?.hasAttribute("data-free-gift")) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }

      const key = rem.getAttribute("data-remove");
      changeQty(key, 0).then(refreshUI);
      e.preventDefault();
    }
  });

  drawer.addEventListener("change", function (e) {
    const qtyInput = e.target.closest("[data-qty]");
    if (!qtyInput) return;
    const line = e.target.closest(".cdp-line");

    // Prevent quantity changes for free gift items
    if (line?.hasAttribute("data-free-gift")) {
      // Reset quantity to 1 if user tries to change it
      qtyInput.value = 1;
      e.preventDefault();
      e.stopPropagation();
      return;
    }

    const key = line?.getAttribute("data-line-key");
    const v = Math.max(0, parseInt(qtyInput.value || "0", 10));
    if (!key) return;
    changeQty(key, v).then(refreshUI);
  });

  /* ============ UPSELL ADDED NOTIFICATION ============ */
  function showUpsellNotification(productName = "Product") {
    // Remove any existing notification
    const existing = document.querySelector('.cdp-upsell-notification');
    if (existing) existing.remove();

    // Create notification element
    const notification = document.createElement('div');
    notification.className = 'cdp-upsell-notification';
    notification.innerHTML = `
      <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.5">
        <path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7" />
      </svg>
      <span>${productName} added to cart!</span>
    `;

    document.body.appendChild(notification);

    // Auto-hide after 3 seconds
    setTimeout(() => {
      notification.classList.add('hiding');
      setTimeout(() => notification.remove(), 300);
    }, 3000);
  }

  /* ============ UPSELL ADD BUTTONS ============ */
  drawer.addEventListener("click", function (e) {
    const btn = e.target.closest("[data-upsell-add]");
    if (!btn) return;

    const card = btn.closest("[data-upsell-card]");
    const sel = card?.querySelector("[data-variant-select]");
    const variantId = sel?.value;
    if (!variantId) return;

    // Get product name for notification
    const productName = card?.querySelector(".cdp-u-title")?.textContent?.trim() || "Product";

    btn.disabled = true;
    btn.setAttribute("aria-busy", "true");
    addVariantFD(variantId, 1)
      .then(() => {
        showUpsellNotification(productName);
        return refreshUI();
      })
      .finally(() => {
        btn.disabled = false;
        btn.removeAttribute("aria-busy");
      });
    e.preventDefault();
  });

  /* ============ COUPON UX ============ */
  const couponInput = drawer.querySelector("[data-coupon]");
  const applyBtn = drawer.querySelector("[data-apply-coupon]");
  const checkoutA = drawer.querySelector("[data-checkout]");
  const discountRow = drawer.querySelector("[data-discount-row]");
  const discountCodeEl = drawer.querySelector("[data-discount-code]");
  const clearBtn = drawer.querySelector("[data-discount-clear]");

  function applyDiscountCookie(code) {
    const ifr = document.createElement("iframe");
    ifr.style.display = "none";
    ifr.src = `/discount/${encodeURIComponent(code)}?redirect=/cart`;
    document.body.appendChild(ifr);
    setTimeout(() => ifr.remove(), 4000);
  }
  function showDiscountRow(code) {
    if (!discountRow) return;
    if (discountCodeEl) discountCodeEl.textContent = code;
    discountRow.hidden = false;
  }
  function hideDiscountRow() {
    if (!discountRow) return;
    discountRow.hidden = true;
    if (discountCodeEl) discountCodeEl.textContent = "";
  }
  function setCheckoutHrefWith(code) {
    if (checkoutA) checkoutA.setAttribute("href", `/checkout?discount=${encodeURIComponent(code)}`);
  }

  const savedCode = sessionStorage.getItem("cdp_discount_code");
  if (savedCode) {
    setCheckoutHrefWith(savedCode);
    if (couponInput) couponInput.value = savedCode;
    showDiscountRow(savedCode);
  }

  applyBtn?.addEventListener("click", () => {
    const code = (couponInput?.value || "").trim();
    if (!code) return;
    sessionStorage.setItem("cdp_discount_code", code);
    setCheckoutHrefWith(code);
    applyDiscountCookie(code);
    showDiscountRow(code);
    applyBtn.textContent = "Applied";
    setTimeout(() => (applyBtn.textContent = "Apply"), 1200);
  });

  clearBtn?.addEventListener("click", () => {
    sessionStorage.removeItem("cdp_discount_code");
    checkoutA?.setAttribute("href", `/checkout`);
    hideDiscountRow();
  });

  /* ============ PUBLIC API ============ */
  window.CartDrawerPremium = { open: openDrawer, close: closeDrawer };

  /* ============ ADD-TO-CART INTERCEPT (DEBOUNCED) ============ */
  let atcBusy = false;

  // Ensure we only attach the handler once to prevent duplicates
  if (!window.__upcartSubmitHandlerAttached) {
    window.__upcartSubmitHandlerAttached = true;

    document.addEventListener("submit", function (e) {
      const form = e.target.closest('form[action*="/cart/add"], form[action="/cart/add"]');
      if (!form) return;

      // Prevent default immediately to stop theme's native handler
      e.preventDefault();
      e.stopImmediatePropagation();

      if (atcBusy) {
        console.warn("ATC ignored due to debounce");
        return false;
      }
      atcBusy = true;

      const btn =
        form.querySelector('button[type="submit"][name="add"], .ProductForm__AddToCart, button[type="submit"]');
      if (btn) {
        btn.disabled = true;
        btn.classList.add("is-loading");
      }

      // Extract quantity from form - check multiple possible locations
      let quantity = 1;
      const quantityInput = form.querySelector('input[name="quantity"], input[type="number"][name*="quantity"], .quantity-input, [data-quantity-input]');
      if (quantityInput) {
        const qtyValue = parseInt(quantityInput.value, 10);
        if (!isNaN(qtyValue) && qtyValue > 0) {
          quantity = qtyValue;
        }
      }

      // Create FormData and ensure quantity is set correctly (not duplicated)
      const fd = new FormData(form);

      // Remove any existing quantity entries to avoid duplication
      fd.delete('quantity');
      // Set the correct quantity
      fd.set('quantity', String(quantity));

      // Ensure variant ID is present
      const variantId = fd.get('id') || form.querySelector('input[name="id"]')?.value;
      if (!variantId) {
        console.error("No variant ID found in form");
        atcBusy = false;
        if (btn) {
          btn.disabled = false;
          btn.classList.remove("is-loading");
        }
        return false;
      }

      // Show loader when adding to cart from form
      if (window.upcart_loader) window.upcart_loader(true);

      fetch(form.action || "/cart/add.js", {
        method: "POST",
        headers: { Accept: "application/json" },
        body: fd,
        credentials: "same-origin"
      })
        .then((response) => {
          if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
          }
          return response.json();
        })
        .then(() => {
          openDrawer();
          // Trigger confetti when product is successfully added
          triggerPartyPopper();
          return refreshUI();
        })
        .catch((err) => {
          console.error("Add to cart error", err);
          // Show error to user if possible
          if (btn) {
            btn.textContent = "Error - Try Again";
            setTimeout(() => {
              if (btn) btn.textContent = btn.getAttribute('data-original-text') || 'Add to cart';
            }, 2000);
          }
        })
        .finally(() => {
          // Hide loader after add to cart completes
          if (window.upcart_loader) window.upcart_loader(false);
          if (btn) {
            btn.disabled = false;
            btn.classList.remove("is-loading");
          }
          // small delay to avoid ultra-fast double click
          setTimeout(() => {
            atcBusy = false;
          }, 800);
        });

      return false;
    }, true); // Use capture phase to intercept early
  }

  /* ============ HEADER CART ICON OPENER ============ */
  document.addEventListener("click", function (e) {
    // Comprehensive list of cart icon selectors to support all themes
    const cartIconSelectors = [
      ".header__cart-icon",                    // Specific theme
      ".header__icon--cart",                   // Dawn theme and variants
      ".m-cart-icon-bubble",                   // Mobile cart icon
      ".navlink--cart",                        // Navigation cart link
      "a[aria-label='Cart']",
      ".header-actions__cart-icon",               // Accessible cart link
      "a[aria-label='cart']",                   // Lowercase variant
      ".header-actions__cart-icon",            // Header actions cart
      "a[href*='/cart']",                      // Any link to cart page
      ".cart-icon",                            // Generic cart icon                      // Generic header icon (if it's a cart link)
      ".site-nav__link[href*='cart']",         // Site nav cart link
      ".Header__Icon[href*='cart']",           // Header icon with cart href
      "[data-cart-icon]",                      // Data attribute cart icon
      "[data-cart-toggle]",                    // Cart toggle button
      ".cart-toggle",                          // Cart toggle class
      ".cart-link",                            // Cart link class
      ".header__cart",                         // Header cart
      "#cart-icon",                            // ID selector
      ".icon-cart",                            // Icon cart class
      ".cart-count-wrapper",                   // Cart count wrapper (often clickable)
      ".cart-bubble",                          // Cart bubble
      ".cart-drawer-toggle",
      ".header-icon-cart",
      "[aria-controls='CartDrawer']"
      // Cart drawer toggle
    ].join(", ");

    const icon = e.target.closest(cartIconSelectors);

    // Additional check: if clicked element or parent has cart-related href
    if (!icon) {
      const link = e.target.closest("a");
      if (link && (link.href.includes("/cart") || link.getAttribute("href")?.includes("/cart"))) {
        const icon = link;
        if (window.CartDrawerPremium && typeof window.CartDrawerPremium.open === "function") {
          e.preventDefault();
          e.stopPropagation();
          window.CartDrawerPremium.open();
        }
        return;
      }
      return;
    }

    if (window.CartDrawerPremium && typeof window.CartDrawerPremium.open === "function") {
      e.preventDefault();
      e.stopPropagation();
      window.CartDrawerPremium.open();
    }
  });

  /* ============ ESCAPE KEY ============ */
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") closeDrawer();
  });

  /* ============ QUICKVIEW BUTTON HANDLER ============ */
  drawer.addEventListener("click", function (e) {
    const quickviewBtn = e.target.closest("[data-quickview-button]");
    if (quickviewBtn) {
      e.preventDefault();
      const productUrl = quickviewBtn.getAttribute("data-product-url");
      if (productUrl) {
        window.location.href = productUrl;
      }
    }
  });

  /* ============ MOBILE UPSELL TOGGLE ============ */
  document.querySelector(".mobile-upsell-btn")?.addEventListener("click", function () {
    document.querySelector(".cdp-upsell")?.classList.add("active");
  });
  document.querySelector(".upsell-mob-close-icon")?.addEventListener("click", function () {
    document.querySelector(".cdp-upsell")?.classList.remove("active");
  });

  /* ============ UPSELL POPUP FUNCTIONALITY ============ */
  const upsellPopup = document.getElementById("upsellPopup");
  const popupProductImage = document.getElementById("popupProductImage");
  const popupProductImage2 = document.getElementById("popupProductImage2");
  const popupProductTitle = document.getElementById("popupProductTitle");
  const popupProductPrice = document.getElementById("popupProductPrice");
  const popupProductCompare = document.getElementById("popupProductCompare");
  const popupQtyInput = document.getElementById("popupQty");
  const popupAddBtn = document.getElementById("popupAddBtn");
  const popupViewBtn = document.getElementById("popupViewBtn");
  const popupVariantsWrap = document.getElementById("popupVariantsWrap");
  const popupVariantBtns = document.getElementById("popupVariantBtns");

  // Store current product data for variant changes
  let currentProductData = null;
  let currentSelectedOptions = {}; // Track selected options for current product

  // Function to format price with HTML support and trailing zero removal
  function formatPriceWithHTML(price, moneyFormat, drawerEl) {
    let formattedPrice = "";

    if (window.Shopify && typeof window.Shopify.formatMoney === "function") {
      formattedPrice = window.Shopify.formatMoney(price, moneyFormat);

      // Check if the result contains HTML tags
      const tempDiv = document.createElement("div");
      tempDiv.innerHTML = formattedPrice;
      const hasHTML = tempDiv.children.length > 0;

      if (hasHTML) {
        // If HTML, remove trailing zeros from text content but keep HTML structure
        const walker = document.createTreeWalker(
          tempDiv,
          NodeFilter.SHOW_TEXT,
          null
        );
        let node;
        while (node = walker.nextNode()) {
          node.textContent = node.textContent.replace(/\.00$/, "").replace(/\.0$/, "");
        }
        formattedPrice = tempDiv.innerHTML;
      } else {
        // If plain text, remove trailing zeros
        formattedPrice = formattedPrice.replace(/\.00$/, "").replace(/\.0$/, "");
      }
    } else {
      // Fallback: format like Liquid would
      const priceAmount = price / 100;
      formattedPrice = priceAmount.toLocaleString("en-IN", {
        minimumFractionDigits: 0,
        maximumFractionDigits: 0
      });
      const currency = drawerEl?.getAttribute("data-currency") || "INR";
      if (currency === "INR") {
        formattedPrice = "₹" + formattedPrice;
      }
    }

    // Replace Rs. with ₹ symbol
    formattedPrice = formattedPrice.replace(/Rs\.?/g, "₹");

    return formattedPrice;
  }

  // Function to find variant based on selected options
  function findVariantByOptions(productData, selectedOptions) {
    return productData.variants.find(variant => {
      return productData.options.every((option, index) => {
        return variant.options[index] === selectedOptions[option.name];
      });
    });
  }

  // Function to update variant selection and UI
  function updateVariantSelection(productData, selectedOptions, targetVariant, moneyFormat, drawerEl) {
    if (!productData || !selectedOptions) return;

    // Find the matching variant
    let selectedVariant = targetVariant;
    if (!selectedVariant) {
      selectedVariant = findVariantByOptions(productData, selectedOptions);
    }

    if (!selectedVariant) {
      // Try to find first available variant with selected options
      selectedVariant = productData.variants.find(v => {
        if (!v.available) return false;
        return productData.options.every((option, index) => {
          return v.options[index] === selectedOptions[option.name];
        });
      });
    }

    // If still no variant found, try to find any available variant that matches most options
    if (!selectedVariant) {
      selectedVariant = productData.variants.find(v => v.available) || productData.variants[0];
      // Update selectedOptions to match the found variant
      if (selectedVariant && selectedVariant.options) {
        productData.options.forEach((option, index) => {
          if (selectedVariant.options[index]) {
            selectedOptions[option.name] = selectedVariant.options[index];
          }
        });
      }
    }

    if (!selectedVariant) return;

    // Update active buttons for each option
    Object.keys(selectedOptions).forEach(optionName => {
      const selectedValue = selectedOptions[optionName];
      const buttons = document.querySelectorAll(
        `.cdp-variant-option-btn[data-option-name="${optionName}"]`
      );
      buttons.forEach(btn => {
        btn.classList.remove('active');
        if (btn.dataset.optionValue === selectedValue) {
          btn.classList.add('active');
        }
      });
    });

    // Format prices with HTML support
    const formattedPrice = formatPriceWithHTML(selectedVariant.price, moneyFormat, drawerEl);
    let formattedComparePrice = "";

    if (selectedVariant.compare_at_price && selectedVariant.compare_at_price > selectedVariant.price) {
      formattedComparePrice = formatPriceWithHTML(selectedVariant.compare_at_price, moneyFormat, drawerEl);
    }

    // Update price display using innerHTML to support HTML
    if (popupProductPrice) {
      popupProductPrice.innerHTML = formattedPrice;
    }

    if (popupProductCompare) {
      if (formattedComparePrice && formattedComparePrice !== "") {
        popupProductCompare.innerHTML = formattedComparePrice;
        popupProductCompare.style.display = "inline";
      } else {
        popupProductCompare.style.display = "none";
      }
    }

    // Update variant ID for add button
    if (popupAddBtn) {
      popupAddBtn.dataset.variantId = selectedVariant.id;
    }

    // Update image if variant has different image
    if (popupProductImage && selectedVariant.featured_image) {
      popupProductImage.src = selectedVariant.featured_image.src || productData.featured_image;
    }

    // Store current selected options
    currentSelectedOptions = { ...selectedOptions };
  }

  // Format price for popup using Shopify money format
  function formatPopupPrice(cents) {
    try {
      // Get money format from drawer element (same as fmtMoney function)
      const drawerEl = document.getElementById("CartDrawerPremium");
      const moneyFormat = drawerEl?.getAttribute("data-money-format") || "${{amount}}";
      const currencyCode = drawerEl?.getAttribute("data-currency") || undefined;
      const safeCents = isFinite(cents) ? cents : 0;
      let result;

      if (window.Shopify && typeof window.Shopify.formatMoney === "function") {
        result = window.Shopify.formatMoney(safeCents, moneyFormat);
      } else {
        const amount = safeCents / 100;
        result = amount.toLocaleString(undefined, {
          style: currencyCode ? "currency" : "decimal",
          currency: currencyCode,
          minimumFractionDigits: 0,
          maximumFractionDigits: 0
        });
      }
      // Replace Rs. with ₹ symbol
      return result.replace(/Rs\.?/g, "₹");
    } catch (e) {
      return "₹" + ((cents || 0) / 100).toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 0 });
    }
  }

  // Handle variant option button click
  function handleVariantOptionClick(btn) {
    if (!btn || !currentProductData) return;

    const optionName = btn.dataset.optionName;
    const optionValue = btn.dataset.optionValue;

    if (!optionName || !optionValue) return;

    // Update selected option
    currentSelectedOptions[optionName] = optionValue;

    // Get money format
    const drawerEl = document.getElementById("CartDrawerPremium");
    const moneyFormat = drawerEl?.getAttribute("data-money-format") || "${{amount}}";

    // Update variant selection
    updateVariantSelection(currentProductData, currentSelectedOptions, null, moneyFormat, drawerEl);
  }

  // Open popup when clicking Add button on upsell card
  drawer.addEventListener("click", async function (e) {
    const openBtn = e.target.closest("[data-open-upsell-popup]");
    if (!openBtn) return;

    e.preventDefault();
    e.stopPropagation();

    const productTitle = openBtn.dataset.productTitle;
    const productImage = openBtn.dataset.productImage;
    const productPrice = openBtn.dataset.productPrice;
    const productComparePrice = openBtn.dataset.productComparePrice;
    const productUrl = openBtn.dataset.productUrl;
    const variantId = openBtn.dataset.variantId;
    const productHandle = openBtn.dataset.productHandle;
    const hasVariants = openBtn.dataset.hasVariants === "true";

    // Populate popup with initial data from Liquid (server-side formatted)
    if (popupProductImage) popupProductImage.src = productImage + "?width=200";
    if (popupProductImage2) popupProductImage2.src = productImage + "?width=200"; // Initially same image
    if (popupProductTitle) popupProductTitle.textContent = productTitle;
    // Use Liquid-formatted price directly (from data-product-price attribute)
    // Product prices from Liquid might contain HTML, so use innerHTML
    if (popupProductPrice) popupProductPrice.innerHTML = productPrice || "";
    if (popupProductCompare) {
      popupProductCompare.innerHTML = productComparePrice || "";
      popupProductCompare.style.display = productComparePrice ? "inline" : "none";
    }
    if (popupQtyInput) popupQtyInput.value = 1;
    if (popupAddBtn) popupAddBtn.dataset.variantId = variantId;
    if (popupViewBtn) popupViewBtn.dataset.productUrl = productUrl;

    // Always fetch product data to get all images
    if (productHandle) {
      try {
        const res = await fetch(`/products/${productHandle}.js`, {
          headers: { Accept: "application/json" }
        });
        const productData = await res.json();
        currentProductData = productData;

        // Set both images from product images array
        if (productData.images && productData.images.length > 0) {
          if (popupProductImage) popupProductImage.src = productData.images[0];
          if (popupProductImage2) {
            // Use second image if available, otherwise use first image
            popupProductImage2.src = productData.images[1] || productData.images[0];
            // Hide second image if only one image available
            popupProductImage2.style.display = productData.images.length > 1 ? "block" : "none";
          }
        }

        // Find the initial variant (use variantId from button, or first available)
        const initialVariantId = variantId ? parseInt(variantId) : null;
        const initialVariant = productData.variants.find(v =>
          (initialVariantId && v.id === initialVariantId) ||
          (!initialVariantId && v.available)
        ) || productData.variants.find(v => v.available) || productData.variants[0];

        // Keep Liquid-formatted price (already set from data-product-price)
        // Only update if the initial variant is different from the one in Liquid
        // Format using Liquid's money_without_trailing_zeros format when needed
        if (initialVariant) {
          // Only update price if variant changed from what Liquid set
          if (initialVariant.id !== parseInt(variantId || 0)) {
            // Variant changed, format price using Liquid's {{ price | money_without_trailing_zeros }} format
            const drawerEl = document.getElementById("CartDrawerPremium");
            const moneyFormat = drawerEl?.getAttribute("data-money-format") || "${{amount}}";

            if (popupProductPrice) {
              const formattedPrice = formatPriceWithHTML(initialVariant.price, moneyFormat, drawerEl);
              popupProductPrice.innerHTML = formattedPrice;
            }

            if (popupProductCompare) {
              if (initialVariant.compare_at_price && initialVariant.compare_at_price > initialVariant.price) {
                const formattedComparePrice = formatPriceWithHTML(initialVariant.compare_at_price, moneyFormat, drawerEl);
                popupProductCompare.innerHTML = formattedComparePrice;
                popupProductCompare.style.display = "inline";
              } else {
                popupProductCompare.style.display = "none";
              }
            }
          }
          // Always update variant ID for add button
          if (popupAddBtn) {
            popupAddBtn.dataset.variantId = initialVariant.id;
          }
        }

        // Handle variants - Group by option name
        const popupVariantOptions = document.getElementById("popupVariantOptions");
        if (hasVariants && popupVariantsWrap && popupVariantOptions) {
          popupVariantsWrap.style.display = "block";

          // Using Shopify.formatMoney with shop.money_format (same as Liquid's {{ price | money_without_trailing_zeros }})
          const drawerEl = document.getElementById("CartDrawerPremium");
          const moneyFormat = drawerEl?.getAttribute("data-money-format") || "${{amount}}";

          // Group variants by option
          const optionGroups = {};
          const selectedOptions = {}; // Track selected option for each option name

          // Initialize selected options with first available variant
          if (initialVariant && initialVariant.options) {
            productData.options.forEach((option, index) => {
              if (initialVariant.options[index]) {
                selectedOptions[option.name] = initialVariant.options[index];
              }
            });
          }

          // Group variants by option values (include ALL variants, not just available)
          productData.options.forEach((option, optionIndex) => {
            const optionName = option.name;
            const uniqueValues = [...new Set(productData.variants
              .map(v => v.options[optionIndex])
            )];

            optionGroups[optionName] = {
              name: optionName,
              values: uniqueValues,
              index: optionIndex
            };
          });

          // Generate HTML for each option group
          let variantOptionsHTML = '';

          Object.keys(optionGroups).forEach(optionName => {
            const optionGroup = optionGroups[optionName];
            const selectedValue = selectedOptions[optionName] || optionGroup.values[0];

            variantOptionsHTML += `
              <div class="cdp-popup-variant-group" data-option-name="${optionName}" data-option-index="${optionGroup.index}">
                <label class="cdp-popup-variant-label">${optionName}:</label>
                <div class="cdp-popup-variant-btns">
            `;

            optionGroup.values.forEach(value => {
              // Find a variant with this option value (prefer available, fallback to any)
              const sampleVariant = productData.variants.find(v =>
                v.options[optionGroup.index] === value && v.available
              ) || productData.variants.find(v =>
                v.options[optionGroup.index] === value
              );

              const isAvailable = sampleVariant ? sampleVariant.available : false;
              const isSelected = value === selectedValue;

              variantOptionsHTML += `
                <button 
                  type="button"
                  class="vv cdp-variant-option-btn ${isSelected ? 'active' : ''} ${!isAvailable ? 'cdp-variant-unavailable' : ''}" 
                  data-option-name="${optionName}"
                  data-option-value="${value}"
                  data-option-index="${optionGroup.index}"
                  data-option-available="${isAvailable}"
                  ${!isAvailable ? 'disabled' : ''}
                >${value}</button>
              `;
            });

            variantOptionsHTML += `
                </div>
              </div>
            `;
          });

          popupVariantOptions.innerHTML = variantOptionsHTML;

          // Update currentSelectedOptions to match selectedOptions
          currentSelectedOptions = { ...selectedOptions };

          // Set initial variant selection
          updateVariantSelection(productData, selectedOptions, initialVariant, moneyFormat, drawerEl);
        } else {
          // No variants - hide variant selector
          if (popupVariantsWrap) popupVariantsWrap.style.display = "none";
        }
      } catch (err) {
        console.error("Error fetching product data:", err);
        if (popupVariantsWrap) popupVariantsWrap.style.display = "none";
        currentProductData = null;
        // Keep the initial price from data attribute if fetch fails
      }
    } else {
      if (popupVariantsWrap) popupVariantsWrap.style.display = "none";
      currentProductData = null;
      // No product handle - use initial price from data attribute as fallback
    }

    // Show popup
    if (upsellPopup) upsellPopup.style.display = "flex";
  });

  // Handle variant option button clicks (event delegation)
  document.addEventListener("click", function (e) {
    const btn = e.target.closest(".cdp-variant-option-btn");
    if (btn && currentProductData) {
      handleVariantOptionClick(btn);
    }
  });

  // Close popup when clicking close button or overlay
  document.addEventListener("click", function (e) {
    if (e.target.closest("[data-close-popup]")) {
      if (upsellPopup) upsellPopup.style.display = "none";
    }
  });

  // Close popup when clicking outside popup content
  if (upsellPopup) {
    upsellPopup.addEventListener("click", function (e) {
      // If click is directly on the popup container (not on content inside)
      if (e.target === upsellPopup || e.target.classList.contains("cdp-popup-overlay")) {
        upsellPopup.style.display = "none";
      }
    });
  }

  // Popup quantity controls
  document.addEventListener("click", function (e) {
    if (e.target.closest("[data-popup-qty-down]")) {
      if (popupQtyInput) {
        const currentVal = parseInt(popupQtyInput.value) || 1;
        if (currentVal > 1) popupQtyInput.value = currentVal - 1;
      }
    }
    if (e.target.closest("[data-popup-qty-up]")) {
      if (popupQtyInput) {
        const currentVal = parseInt(popupQtyInput.value) || 1;
        popupQtyInput.value = currentVal + 1;
      }
    }
  });

  // Add to cart from popup
  if (popupAddBtn) {
    popupAddBtn.addEventListener("click", async function () {
      const variantId = this.dataset.variantId;
      const quantity = parseInt(popupQtyInput?.value) || 1;

      if (!variantId) return;

      // Get product name for notification
      const productName = popupProductTitle?.textContent?.trim() || "Product";

      this.disabled = true;
      this.textContent = "Adding...";

      // Show loader when adding to cart from popup
      if (window.upcart_loader) window.upcart_loader(true);

      try {
        const res = await fetch("/cart/add.js", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: variantId, quantity: quantity }),
        });

        if (res.ok) {
          // Show notification
          showUpsellNotification(productName);
          // Trigger confetti when product is added from popup
          triggerPartyPopper();
          // Close popup and refresh cart
          if (upsellPopup) upsellPopup.style.display = "none";
          await refreshUI();
        }
      } catch (err) {
        console.error("Error adding to cart:", err);
      } finally {
        // Hide loader after popup add to cart completes
        if (window.upcart_loader) window.upcart_loader(false);
        this.disabled = false;
        this.textContent = "Add";
      }
    });
  }

  // View Details button - redirect to product page
  if (popupViewBtn) {
    popupViewBtn.addEventListener("click", function () {
      const productUrl = this.dataset.productUrl;
      if (productUrl) {
        window.location.href = productUrl;
      }
    });
  }
  // console.log("Upcart: Progressbar + Upsell App Initialized");


  (() => {
    const themes = ["Horizon", "Tinker", "Savor", "Atelier", "Heritage", "Fabric", "Ritual"];
    if (!themes.includes(window.Shopify?.theme?.schema_name)) return;

    let lock = false;

    new MutationObserver(() => {
      if (lock) return;

      const drawer = document.querySelector('.cart-drawer__dialog[open]');
      if (!drawer) return;

      const btn = document.querySelector('.cart-drawer__close-button');
      if (!btn) return;

      lock = true;
      btn.click();
      setTimeout(() => lock = false, 400);
    }).observe(document.body, { childList: true, subtree: true });
  })();

})();



const cartButton = document.querySelector('[aria-controls="cart-drawer"]');

if (cartButton) {
  cartButton.addEventListener('click', function () {
    setTimeout(() => {
      if (window.CartDrawerPremium?.open) {
        window.CartDrawerPremium.open();
      }
    }, 300);
  });
}
document.addEventListener("DOMContentLoaded", function () {
  document.addEventListener("click", function (e) {
    if (e.target.closest(".view-cart")) {
      window.location.href = "/cart";
    }
  });
});



