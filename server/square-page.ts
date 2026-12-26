// Keep the browser program as JavaScript text. Serializing a transpiled function
// leaks tsx/esbuild helper references into the isolated payment page.
export const squareClientScript = () => String.raw`(() => {
  const config = JSON.parse(
    document.getElementById("payment-config").textContent,
  );
  const finish = () => {
    if (window.parent !== window)
      window.parent.postMessage(
        { type: "cafe-payment", checkoutId: config.checkoutId },
        location.origin,
      );
    else location.assign(config.returnUrl);
  };
  const status = document.getElementById("status");
  const button = document.getElementById("submit");
  const back = document.getElementById("back");
  const cancel = document.getElementById("cancel");
  cancel?.addEventListener("click", async () => {
    cancel.disabled = true;
    try {
      const response = await fetch(location.pathname, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cancel: true }),
      });
      const result = await response.json();
      if (!response.ok)
        throw new Error(result.error || "Cancellation is still processing.");
      finish();
    } catch (error) {
      status.textContent = error.message;
      cancel.disabled = false;
    }
  });
  back.href = config.returnUrl;
  if (window.parent !== window) back.hidden = true;
  let instrument;
  let payments;
  let busy = false;
  const act = async () => {
    if (busy) return;
    const consent = document.getElementById("consent");
    if (config.purpose === "save" && !consent?.checked) {
      status.textContent = "Please confirm you want to save this card.";
      return;
    }
    busy = true;
    button.disabled = true;
    status.textContent = "Please wait…";
    try {
      const name =
        document.getElementById("cardholder")?.value.trim() || config.name;
      const details = {
        intent: config.purpose === "save" ? "STORE" : "CHARGE",
        customerInitiated: true,
        sellerKeyedIn: false,
        billingContact: { givenName: name, email: config.email },
      };
      if (config.purpose !== "save") {
        details.amount = config.amount;
        details.currencyCode = config.currency;
      }
      const token =
        config.method === "card"
          ? await instrument.tokenize(details, config.cardId)
          : await instrument.tokenize();
      if (token.status !== "OK")
        throw new Error(
          token.status === "Cancel"
            ? "Payment cancelled. You can try again or choose another method."
            : "Payment verification did not complete. Check the details or try another method.",
        );
      // Wallet tokenization must start synchronously from the button click.
      // Buyer verification follows it, before sending anything to our server.
      const verification =
        config.method === "card"
          ? null
          : await payments.verifyBuyer(token.token, details);
      const response = await fetch(location.pathname, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sourceId: token.token,
          ...(verification?.token
            ? { verificationToken: verification.token }
            : {}),
          name,
          consent: !!consent?.checked,
        }),
      });
      const result = await response.json();
      if (!response.ok)
        throw new Error((result.error || "Unable to complete this request.") +
          (response.headers.get("X-Request-ID") ? " Request ID: " + response.headers.get("X-Request-ID") : ""));
      if (config.purpose === "save") {
        status.textContent =
          "Card saved successfully. Return to the app to view your saved cards.";
        button.hidden = true;
      } else if (result.status === "fulfilled") finish();
      else {
        status.textContent =
          "Payment is processing. Return to the app to check its status.";
        button.hidden = true;
      }
    } catch (error) {
      status.textContent = error.message;
    } finally {
      busy = false;
      button.disabled = false;
    }
  };
  (async () => {
    try {
      const localSandbox = config.environment === "sandbox" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
      if (!window.isSecureContext ||
          (location.protocol !== "https:" && !localSandbox))
        throw new Error(
          "Secure payments require an HTTPS site. Open the live app to use Apple Pay, Google Pay or Square card payments.",
        );
      if (
        config.method === "apple-pay" &&
        (location.protocol !== "https:" ||
          ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname))
      )
        throw new Error(
          "Apple Pay requires a registered HTTPS domain and cannot be used on localhost. Open the live app in Safari with Apple Pay set up.",
        );
      if (!window.Square)
        throw new Error(
          "The secure Square payment form could not load. Check your connection and reload this page.",
        );
      payments = window.Square.payments(
        config.applicationId,
        config.locationId,
      );
      if (config.method === "card") {
        instrument = await payments.card();
        if (config.purpose === "save" || config.guest)
          await instrument.attach("#card-container");
      } else {
        const request = payments.paymentRequest({
          countryCode: config.country,
          currencyCode: config.currency,
          total: { amount: config.amount, label: "Order total" },
        });
        if (config.method === "apple-pay")
          instrument = await payments.applePay(request);
        else {
          instrument = await payments.googlePay(request);
          await instrument.attach("#wallet-container");
          document
            .getElementById("wallet-container")
            .addEventListener("click", () => void act());
          button.hidden = true;
        }
      }
      if (config.method === "apple-pay") {
        button.classList.add("apple-pay");
        button.textContent = "Pay with Apple Pay";
        button.setAttribute("aria-label", "Pay with Apple Pay");
      }
      button.disabled = false;
      status.textContent = "";
      button.addEventListener("click", () => void act());
    } catch (error) {
      console.warn("Square payment initialization failed:", error.name, error.message);
      const message =
        config.method === "apple-pay"
          ? "Apple Pay is unavailable. Use Safari with Apple Pay set up, and ask the cafe to check its Apple Pay domain registration in Square."
          : config.method === "google-pay"
            ? "Google Pay is unavailable. Use a supported browser with a Google Pay wallet and check the cafe's Square connection."
            : "This payment method is unavailable. Return to the app to choose another method.";
      status.textContent =
        error.message?.startsWith("Secure payments require") ||
        error.message?.startsWith("Apple Pay requires") ||
        error.message?.startsWith("The secure Square")
          ? error.message
          : message;
    }
  })();
})();`;

export function squarePage(config: Record<string, unknown>, nonce: string) {
  const sdk =
    config.environment === "production"
      ? "https://web.squarecdn.com"
      : "https://sandbox.web.squarecdn.com";
  const json = JSON.stringify(config).replace(/</g, "\\u003c");
  const save = config.purpose === "save";
  const title = save
    ? "Save card securely"
    : config.method === "apple-pay"
      ? "Apple Pay"
      : config.method === "google-pay"
        ? "Google Pay"
        : config.guest
          ? "Pay by card"
          : "Pay with saved card";
  return {
    csp: `default-src 'none'; script-src 'self' 'nonce-${nonce}' ${sdk} https://pay.google.com; frame-src ${sdk} https://pay.google.com; connect-src 'self' ${sdk} https://pci-connect.squareup.com https://pci-connect.squareupsandbox.com https://o160250.ingest.sentry.io https://pay.google.com; style-src 'unsafe-inline' ${sdk}; font-src https://square-fonts-production-f.squarecdn.com https://d1g145x70srn7h.cloudfront.net; img-src data: ${sdk} https://pay.google.com https://www.gstatic.com; base-uri 'none'; form-action 'self'; frame-ancestors 'self'`,
    html: `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><script src="${sdk}/v1/square.js" nonce="${nonce}"></script><style>body{font:16px Arial,sans-serif;max-width:440px;margin:40px auto;padding:20px;color:#111}#submit,#cancel,#back{font:inherit;line-height:22px;display:block;padding:14px;border:1px solid #222;border-radius:8px;text-align:center;margin:16px 0;background:#000;color:white;text-decoration:none}#submit,#cancel{width:100%;cursor:pointer}#submit:disabled,#cancel:disabled{opacity:.4}#submit[hidden],#cancel[hidden],#back[hidden]{display:none}#submit.apple-pay{-webkit-appearance:-apple-pay-button;-apple-pay-button-style:black;-apple-pay-button-type:pay;min-height:48px}label{display:block;margin:16px 0}input[type=text]{display:block;box-sizing:border-box;width:100%;padding:12px;margin-top:8px;border:1px solid #888;border-radius:8px}#status{line-height:1.5}</style></head><body><h1>${title}</h1>${save ? '<label>Name on card<input id="cardholder" type="text" maxlength="120" autocomplete="cc-name"></label><div id="card-container"></div><label><input id="consent" type="checkbox"> I agree to save this card with Square for future cafe payments.</label>' : config.guest && config.method === "card" ? '<div id="card-container"></div><p>Your card details are securely processed by Square and are not saved.</p>' : "<p>Complete payment using the method selected in the app.</p>"}<div id="wallet-container"></div><button id="submit" disabled>${save ? "Save card" : "Pay now"}</button>${save ? "" : '<button id="cancel">Cancel payment</button>'}<p id="status" role="status">Loading secure payment form…</p><a id="back">Return to app</a><script id="payment-config" type="application/json" nonce="${nonce}">${json}</script><script src="../client.js" nonce="${nonce}"></script></body></html>`,
  };
}
