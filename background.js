let copiedCookies = [];
let copiedLocalStorage = {}; // added to hold last-copied localStorage entries

chrome.contextMenus.removeAll(() => {
  chrome.contextMenus.create({
    id: "copyCookies",
    title: "Copy cookies (configured list)",
    contexts: ["all"]
  });
  chrome.contextMenus.create({
    id: "applyCookies",
    title: "Apply copied cookies here",
    contexts: ["all"]
  });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  const tabId = tab?.id;
  if (info.menuItemId === "copyCookies") {
    // get cookieNames and options controlling static/localStorage copying
    chrome.storage.sync.get({ cookieNames: [], staticCookies: [], copyLocalStorage: false }, async (items) => {
      const cookies = await chrome.cookies.getAll({ url: tab.url });
      copiedCookies = cookies.filter(c => items.cookieNames.includes(c.name));

      // optionally read localStorage from the page and keep it in memory
      copiedLocalStorage = {};
      if (items.copyLocalStorage) {

        try {
          const res = await chrome.scripting.executeScript({
            target: { tabId },
            func: () => {
              const data = {};
                for (let i = 0; i < localStorage.length; i++) {
                  const k = localStorage.key(i);
                  data[k] = localStorage.getItem(k);
                }
              return data;
            }
          });
          copiedLocalStorage = (res && res[0] && res[0].result) || {};
        } catch (e) {
          console.warn("Failed to read localStorage from page:", e);
        }
      }

      // copy to clipboard the document-cookie + localStorage setter payload
      await copyTextToClipboardOnPage(tabId, formatDocumentCookies(copiedCookies, items.staticCookies, copiedLocalStorage));
      console.log("Copied cookies:", copiedCookies);
      if (items.copyLocalStorage) console.log("Copied localStorage keys:", Object.keys(copiedLocalStorage));
    });
  }

  if (info.menuItemId === "applyCookies") {
    chrome.storage.sync.get({ staticCookies: [], staticLocalStorage: [] }, async (items) => {
      const url = new URL(tab.url);
      // apply copied cookies
      for (const c of copiedCookies) {
        chrome.cookies.set({
          url: url.origin,
          name: c.name,
          value: c.value,
          path: "/"
        });
      }
      // apply static cookies from options
      for (const s of items.staticCookies) {
        const [name, value] = s.split("=");
        if (name && value !== undefined) {
          chrome.cookies.set({
            url: url.origin,
            name: name.trim(),
            value: value.trim(),
            path: "/"
          });
        }
      }

      // apply copied localStorage (if any) to the target tab
      try {
        if (copiedLocalStorage && Object.keys(copiedLocalStorage).length) {
          await chrome.scripting.executeScript({
            target: { tabId: tabId },
            func: (data) => {
              for (const k in data) {
                try { localStorage.setItem(k, data[k]); } catch (e) { /* ignore */ }
              }
            },
            args: [copiedLocalStorage]
          });
        }

        // apply static localStorage entries from options (each "key=value")
        if (Array.isArray(items.staticLocalStorage) && items.staticLocalStorage.length) {
          const staticEntries = {};
          for (const kv of items.staticLocalStorage) {
            const idx = kv.indexOf("=");
            if (idx > -1) {
              const k = kv.substring(0, idx).trim();
              const v = kv.substring(idx + 1).trim();
              if (k) staticEntries[k] = v;
            }
          }
          if (Object.keys(staticEntries).length) {
            await chrome.scripting.executeScript({
              target: { tabId: tabId },
              func: (data) => {
                for (const k in data) {
                  try { localStorage.setItem(k, data[k]); } catch (e) { /* ignore */ }
                }
              },
              args: [staticEntries]
            });
          }
        }
      } catch (e) {
        console.warn("Failed to apply localStorage to page:", e);
      }

      console.log("Applied cookies (copied + static) and localStorage (copied + static)");
    });
  }
});

function formatDocumentCookies(copiedCookies, staticCookies, localStorageData) {
  var result = `<script>\n`
  for (const c of copiedCookies) {
    result += `document.cookie = ${JSON.stringify(`${c.name}=${c.value}; path=/`)};\n`;
  }
  for (const s of staticCookies) {
    result += `document.cookie = ${JSON.stringify(`${s}; path=/`)};\n`;
  }

  // include localStorage setters if present
  if (localStorageData && Object.keys(localStorageData).length) {
    for (const k of Object.keys(localStorageData)) {
      result += `localStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(localStorageData[k])});\n`;
    }
  }

  result += `</script>`
  return result

}

// Copia texto para clipboard na página (Content Script ad hoc)
async function copyTextToClipboardOnPage(tabId, text) {
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      func: (t) => navigator.clipboard.writeText(t),
      args: [text]
    });
  } catch (e) {
    await chrome.scripting.executeScript({
      target: { tabId },
      func: (t) => {
        const ta = document.createElement("textarea");
        ta.value = t;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        ta.remove();
      },
      args: [text]
    });
  }
}
