const calm = matchMedia("(prefers-reduced-motion: reduce)");
const finePointer = matchMedia("(hover: hover) and (pointer: fine)");

function setVars(element, vars) {
  for (const [name, value] of Object.entries(vars)) element.style.setProperty(name, value);
}

/** Calls the handler at most once per frame with the latest pointer event. */
function onPointer(target, handler) {
  let latest = null;
  target.addEventListener("pointermove", (event) => {
    if (calm.matches || !finePointer.matches) return;
    const queued = latest !== null;
    latest = event;
    if (queued) return;
    requestAnimationFrame(() => {
      if (latest) handler(latest);
      latest = null;
    });
  });
}

/** Header state, progress bar and the fade-and-rise of sections below the first screen. */
function startScroll() {
  const header = document.querySelector(".site-header");
  const progress = document.querySelector(".progress");
  const pending = new Set();

  const reveal = (element) => {
    if (!pending.delete(element)) return;
    element.classList.replace("pending", "shown");
    if (element.id === "shelf") runShelf(element);
  };

  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) if (entry.isIntersecting) reveal(entry.target);
    },
    { rootMargin: "0px 0px -12% 0px" },
  );

  if (!calm.matches) {
    for (const element of document.querySelectorAll("[data-reveal]")) {
      if (element.getBoundingClientRect().top < innerHeight) continue;
      const siblings = [...element.parentElement.children].filter((c) => c.matches("[data-reveal]"));
      if (element.matches(".card")) setVars(element, { "--order": siblings.indexOf(element) % 3 });
      element.classList.add("pending");
      if (element.id === "shelf") element.classList.add("armed");
      pending.add(element);
      observer.observe(element);
    }
  }

  let queued = false;
  const update = () => {
    queued = false;
    const max = document.documentElement.scrollHeight - innerHeight;
    setVars(progress, { "--progress": max > 0 ? Math.min(scrollY / max, 1) : 0 });
    header.classList.toggle("condensed", scrollY > 24);
    // A jump (anchor link, End key) can pass an element without it ever intersecting.
    for (const element of pending) {
      if (element.getBoundingClientRect().bottom < 0) reveal(element);
    }
  };
  addEventListener(
    "scroll",
    () => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(update);
    },
    { passive: true },
  );
  update();
}

/** Sweeps across the files: those with a copy elsewhere go, the last copies light up. */
function runShelf(shelf) {
  shelf.classList.remove("run");
  shelf.classList.add("armed");
  void shelf.offsetWidth; // restart the transitions from the armed state
  shelf.classList.add("run");
  shelf.classList.remove("armed");
}

function startShelf() {
  const shelf = document.querySelector("#shelf");
  const tiles = [...shelf.querySelectorAll(".tile")];
  const button = document.querySelector("#shelf-replay");
  const place = () => {
    const width = shelf.clientWidth;
    for (const tile of tiles) setVars(tile, { "--col": (tile.offsetLeft / width) * 4 });
  };
  place();
  addEventListener("resize", place);
  button.hidden = calm.matches;
  button.addEventListener("click", () => runShelf(shelf));
  calm.addEventListener("change", () => {
    button.hidden = calm.matches;
    if (calm.matches) shelf.classList.remove("armed", "run");
  });
}

function startPointerEffects() {
  const hero = document.querySelector(".hero");
  const tilt = document.querySelector(".tilt");
  onPointer(hero, (event) => {
    const box = tilt.getBoundingClientRect();
    const clamp = (value) => Math.max(-1, Math.min(1, value));
    const x = clamp((event.clientX - box.left - box.width / 2) / (box.width / 2));
    const y = clamp((event.clientY - box.top - box.height / 2) / (box.height / 2));
    setVars(tilt, { "--ry": `${x * 3}deg`, "--rx": `${y * -2.5}deg` });
  });
  hero.addEventListener("pointerleave", () => setVars(tilt, { "--rx": "0deg", "--ry": "0deg" }));

  for (const card of document.querySelectorAll(".card")) {
    onPointer(card, (event) => {
      const box = card.getBoundingClientRect();
      setVars(card, {
        "--mx": `${event.clientX - box.left}px`,
        "--my": `${event.clientY - box.top}px`,
      });
    });
  }

  for (const button of document.querySelectorAll(".magnetic")) {
    onPointer(button, (event) => {
      const box = button.getBoundingClientRect();
      setVars(button, {
        "--tx": `${(event.clientX - box.left - box.width / 2) * 0.18}px`,
        "--ty": `${(event.clientY - box.top - box.height / 2) * 0.3}px`,
      });
    });
    button.addEventListener("pointerleave", () => setVars(button, { "--tx": "0px", "--ty": "0px" }));
  }
}

/** Stops looping animations that nobody can see. */
function startPausing() {
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) entry.target.classList.toggle("paused", !entry.isIntersecting);
  });
  for (const element of document.querySelectorAll(".ring, .bento, .hero")) observer.observe(element);
  document.addEventListener("visibilitychange", () => {
    document.querySelector(".backdrop").classList.toggle("paused", document.hidden);
  });
}

export function startMotion() {
  startShelf();
  startScroll();
  startPointerEffects();
  startPausing();
}
