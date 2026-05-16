(() => {
  const CURRENCY_RE = /[$€£¥]|USD|EUR|GBP|CHF|CAD|AUD/i;

  function shouldSkipElement(element) {
    const tag = element.tagName?.toLowerCase();

    return (
      tag === "script" ||
      tag === "style" ||
      tag === "textarea" ||
      tag === "input" ||
      tag === "code" ||
      tag === "pre" ||
      element.isContentEditable
    );
  }

  function normalizeSplitCents(text) {
    return text
      // "$ 12 97" or "$12 97" -> "$12.97"
      .replace(/([$€£])\s*(\d{1,4})\s+(\d{2})(?!\d)/g, "$1$2.$3")

      // "$12. 97" -> "$12.97"
      .replace(/([$€£])\s*(\d{1,4})\s*[.,]\s+(\d{2})(?!\d)/g, "$1$2.$3")

      // "$12\n97" -> "$12.97"
      .replace(/([$€£])\s*(\d{1,4})\s*\n\s*(\d{2})(?!\d)/g, "$1$2.$3");
  }

  function visibleText(element) {
    return Array.from(element.childNodes)
      .map((node) => {
        if (node.nodeType === Node.TEXT_NODE) return node.nodeValue;
        if (node.nodeType === Node.ELEMENT_NODE) {
          const style = window.getComputedStyle(node);
          if (style.display === "none" || style.visibility === "hidden") return "";
          return visibleText(node);
        }
        return "";
      })
      .join("");
  }

  function parseLocalizedNumber(rawNumber) {
    const s = rawNumber
      .trim()
      .replace(/\s/g, "")
      .replace(/['’]/g, "");

    const lastComma = s.lastIndexOf(",");
    const lastDot = s.lastIndexOf(".");

    let decimalSeparator = null;

    if (lastComma !== -1 && lastDot !== -1) {
      decimalSeparator = lastComma > lastDot ? "," : ".";
    } else if (lastComma !== -1) {
      const digitsAfter = s.length - lastComma - 1;
      decimalSeparator = digitsAfter === 2 ? "," : null;
    } else if (lastDot !== -1) {
      const digitsAfter = s.length - lastDot - 1;
      decimalSeparator = digitsAfter === 2 ? "." : null;
    }

    let normalized = s;

    if (decimalSeparator === ",") {
      normalized = normalized.replace(/\./g, "").replace(",", ".");
    } else if (decimalSeparator === ".") {
      normalized = normalized.replace(/,/g, "");
    } else {
      normalized = normalized.replace(/[,.]/g, "");
    }

    const value = Number.parseFloat(normalized);
    return Number.isFinite(value) ? value : null;
  }

  const PRICE_RE =
    /(?:([$€£¥])\s*)?((?:\d{1,3}(?:[.,\s'’]\d{3})+|\d+)(?:[.,]\d{1,2})?)(?:\s*([$€£¥]|USD|EUR|GBP|CHF|CAD|AUD))?/i;

  function parsePriceFromText(text) {
    const compact = normalizeSplitCents(text).replace(/\s+/g, " ").trim();

    if (!CURRENCY_RE.test(compact)) return null;

    const match = compact.match(PRICE_RE);
    if (!match) return null;

    const leadingCurrency = match[1] || "";
    const numberPart = match[2];
    const trailingCurrency = match[3] || "";

    let currency = leadingCurrency || trailingCurrency;

    // Fallback: if the regex matched the number but missed a separated currency
    // symbol/code elsewhere in the same visible container, recover it here.
    if (!currency) {
      const currencyMatch = compact.match(/[$€£¥]|USD|EUR|GBP|CHF|CAD|AUD/i);
      currency = currencyMatch ? currencyMatch[0] : "";
    }

    const value = parseLocalizedNumber(numberPart);
    if (value === null) return null;

    const currencyIndex = currency ? compact.indexOf(currency) : -1;
    const numberIndex = compact.indexOf(numberPart);

    return {
      value,
      currency,
      trailing: currencyIndex > numberIndex
    };
  }

  function formatRoundedPrice(price) {
    const rounded = Math.ceil(price.value).toLocaleString();

    if (!price.currency) return rounded;

    const currency = /^[A-Z]{3}$/i.test(price.currency)
      ? price.currency.toUpperCase()
      : price.currency;

    if (/^[A-Z]{3}$/i.test(currency) || price.trailing) {
      return `${rounded} ${currency}`;
    }

    return `${currency}${rounded}`;
  }

  function isLikelyPriceContainer(element) {
    if (shouldSkipElement(element)) return false;
    if (element.dataset.priceRounded === "true") return false;

    const text = visibleText(element).replace(/\s+/g, " ").trim();

    return (
      text.length > 0 &&
      text.length <= 80 &&
      CURRENCY_RE.test(text) &&
      /\d/.test(text)
    );
  }


  function extractWalmartCurrentPrice(text) {
    const compact = text.replace(/\s+/g, " ").trim();

    const currentMatch = compact.match(
      /current price\s+now\s+([$€£¥]\s*\d[\d,.\s'’]*\d?)/i
    );

    if (currentMatch) {
      return currentMatch[1];
    }

    const nowMatch = compact.match(
      /\bnow\s+([$€£¥]\s*\d[\d,.\s'’]*\d?)/i
    );

    if (nowMatch) {
      return nowMatch[1];
    }

    return null;
  }

  function runWalmart(root = document.body) {
    if (!location.hostname.includes("walmart.")) return;

    const elements = root.querySelectorAll(
      '[data-automation-id="product-price"], [data-test-id="gpt-global-product-price"]'
    );

    for (const element of elements) {
      if (element.dataset.priceRounded === "true") continue;

      const rawText = visibleText(element);
      const currentPriceText = extractWalmartCurrentPrice(rawText);

      console.debug("[Price Rounder Walmart]", {
        rawText,
        currentPriceText,
        element
      });

      if (!currentPriceText) continue;

      const parsed = parsePriceFromText(currentPriceText);
      if (!parsed) continue;
      if (Number.isInteger(parsed.value)) continue;

      element.textContent = formatRoundedPrice(parsed);
      element.dataset.priceRounded = "true";
    }
  }

  function findPriceContainers(root = document.body) {
    const candidates = [];

    const walker = document.createTreeWalker(
      root,
      NodeFilter.SHOW_ELEMENT,
      {
        acceptNode(element) {
          if (shouldSkipElement(element)) return NodeFilter.FILTER_REJECT;
          if (!isLikelyPriceContainer(element)) return NodeFilter.FILTER_SKIP;
          return NodeFilter.FILTER_ACCEPT;
        }
      }
    );

    while (walker.nextNode()) {
      candidates.push(walker.currentNode);
    }

    return candidates.filter((element) => {
      return !Array.from(element.children).some(isLikelyPriceContainer);
    });
  }

  function processPriceContainer(element) {
    if (element.dataset.priceRounded === "true") return;

    const rawText = visibleText(element);
    console.debug("[Price Rounder candidate]", rawText, element);
    const parsed = parsePriceFromText(rawText);

    //const parsed = parsePriceFromText(visibleText(element));
    if (!parsed) return;
    if (Number.isInteger(parsed.value)) return;

    element.textContent = formatRoundedPrice(parsed);
    element.dataset.priceRounded = "true";
  }

  function run(root = document.body) {
    if (!root) return;

    runWalmart(root);

    for (const element of findPriceContainers(root)) {
      processPriceContainer(element);
    }
  }

  run();

  const observer = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      for (const node of mutation.addedNodes) {
        if (node.nodeType === Node.ELEMENT_NODE) {
          run(node);
        }
      }
    }
  });

  observer.observe(document.body, {
    childList: true,
    subtree: true
  });
})();