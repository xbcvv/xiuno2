/**
 * 前台危险操作确认（v1.0.23）。
 *
 * 用于管理员在主题页删除主题 / 删除回复：表单带 `data-confirm="提示文案"`，
 * 提交前弹一次原生 confirm，取消则不提交。没挂 data-confirm 的表单不受影响。
 *
 * 列表页的批量表单（勾选数 `{n}` 替换）由 thread-mod.js 处理，这里只管表单级提示。
 */
(function () {
  'use strict';

  function confirmSubmit(event) {
    var form = event.target;
    if (!form || !form.hasAttribute) return;
    var text = form.getAttribute('data-confirm');
    if (!text) return;
    if (!window.confirm(text)) {
      event.preventDefault();
      event.stopPropagation();
    }
  }

  document.addEventListener('submit', confirmSubmit, true);
})();
