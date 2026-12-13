(() => {
  const player = document.getElementById("player");
  const watch = document.getElementById("watch");
  if (!player || !watch) return;

  watch.addEventListener("click", (event) => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.ctrlKey ||
      event.shiftKey ||
      event.metaKey ||
      event.altKey
    ) {
      return;
    }

    event.preventDefault();

    const iframe = document.createElement("iframe");
    iframe.src =
      "https://www.youtube-nocookie.com/embed/live_stream?channel=UCZKojzWRkkq76urR-hf8Qtg&autoplay=1";
    iframe.title = "Terrametry live on YouTube";
    iframe.allow =
      "autoplay; encrypted-media; fullscreen; picture-in-picture";
    iframe.allowFullscreen = true;
    iframe.referrerPolicy = "strict-origin-when-cross-origin";

    player.replaceChildren(iframe);
    player.classList.add("is-playing");
    iframe.focus();
  });
})();
