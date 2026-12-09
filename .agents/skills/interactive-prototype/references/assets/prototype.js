// 原型站本地交互：点击 [data-state] 切换同名 [data-panel]，其余面板隐藏。
// 零依赖、双击 HTML 即可运行；check-prototype --browser 会实际点击验证。
(function () {
  function activate(state) {
    var panels = document.querySelectorAll('[data-panel]');
    for (var i = 0; i < panels.length; i += 1) {
      panels[i].hidden = panels[i].getAttribute('data-panel') !== state;
    }
  }

  document.addEventListener('click', function (event) {
    var trigger = event.target.closest ? event.target.closest('[data-state]') : null;
    if (!trigger) return;
    event.preventDefault();
    activate(trigger.getAttribute('data-state'));
  });
})();
