window.codexPlus.extension((ctx) => {
  ctx.registerSlot({
    slot: "composer.above",
    render: ({ container }) => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = "打个招呼";
      const greet = () => ctx.toast("你好，Codex Max！", { type: "info" });
      button.addEventListener("click", greet);
      container.appendChild(button);
      return () => {
        button.removeEventListener("click", greet);
        button.remove();
      };
    },
  });
});
