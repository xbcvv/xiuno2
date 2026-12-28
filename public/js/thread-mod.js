/**
 * 列表页管理员工具栏（v1.0.23 / v1.0.24）：勾选主题 → 管理 / 回复 / 移动 / 删除。
 *
 * 对应旧站 `thread_list_mod.inc.htm`：勾选框 `name="tids"` 包在工具栏表单里，
 * 提交按钮通过 `button[formaction]` 指向不同接口，不需要额外拼请求。
 * 本脚本只负责：
 * - 全选 / 半选状态；
 * - 未勾选时提示、删除二次确认；
 * - v1.0.24 的「管理」弹窗：点工具栏「管理」把当前勾选的 `tids` 复制进弹窗表单，
 *   点列表行「管理」按钮带出该行当前值（单条整体覆盖写）。
 */
(function () {
  'use strict';

  function qs(id) {
    return document.getElementById(id);
  }

  function boxes() {
    return Array.prototype.slice.call(document.querySelectorAll('input[type="checkbox"][name="tids"]'));
  }

  function checkedBoxes() {
    return boxes().filter(function (el) {
      return el.checked;
    });
  }

  /* ------------------------------ 全选 ------------------------------ */

  function setupAll(form) {
    var all = form.querySelector('[data-mod-check-all]');
    if (!all) return;
    function refresh() {
      var list = boxes();
      var checked = list.filter(function (el) {
        return el.checked;
      }).length;
      all.checked = list.length > 0 && checked === list.length;
      all.indeterminate = checked > 0 && checked < list.length;
    }
    all.addEventListener('change', function () {
      boxes().forEach(function (el) {
        el.checked = all.checked;
      });
      refresh();
    });
    document.addEventListener('change', function (event) {
      if (event.target && event.target.name === 'tids') refresh();
    });
    refresh();
  }

  /* --------------------------- 管理弹窗 --------------------------- */

  var dialog = document.querySelector('[data-mod-dialog]');

  function setBackdrop(open) {
    var backdrop = qs('thread-mod-modal-backdrop');
    if (open) {
      if (!backdrop) {
        backdrop = document.createElement('div');
        backdrop.id = 'thread-mod-modal-backdrop';
        backdrop.className = 'modal-backdrop fade';
        document.body.appendChild(backdrop);
      }
      /* 强制回流，让 fade-in 过渡生效 */
      void backdrop.offsetWidth;
      backdrop.classList.add('show');
    } else if (backdrop) {
      backdrop.classList.remove('show');
      backdrop.style.display = 'none';
    }
    document.body.classList.toggle('modal-open', open);
  }

  function openDialog(open) {
    if (!dialog) return;
    dialog.style.display = open ? 'block' : 'none';
    dialog.classList.toggle('show', open);
    dialog.setAttribute('aria-hidden', open ? 'false' : 'true');
    setBackdrop(open);
    if (!open) return;
    var first = dialog.querySelector('select[name="digest"]');
    if (first && first.focus) first.focus();
  }

  function setValue(id, value) {
    var el = qs(id);
    if (el) el.value = value;
  }

  function syncColorPicker() {
    var text = qs('thread-mod-hlight');
    var picker = qs('thread-mod-hlight-color');
    if (!text || !picker) return;
    var value = (text.value || '').trim();
    if (/^#[0-9a-fA-F]{6}$/.test(value)) picker.value = value.toUpperCase();
  }

  /** 勾选多条：只带 tids，字段一律「不修改」 */
  function fillFromSelection(selected) {
    var holder = qs('thread-mod-tids');
    if (holder) {
      holder.innerHTML = '';
      selected.forEach(function (el) {
        var input = document.createElement('input');
        input.type = 'hidden';
        input.name = 'tids';
        input.value = el.value;
        holder.appendChild(input);
      });
    }
    setValue('thread-mod-tid', '');
    setValue('thread-mod-digest', '');
    setValue('thread-mod-top', '');
    setValue('thread-mod-hlight', '');
    setValue('thread-mod-bold', '');
    var subject = qs('thread-mod-target');
    if (subject) subject.textContent = String(selected.length);
  }

  /** 单条：带出该行当前值（整体覆盖写） */
  function fillFromRow(d) {
    var holder = qs('thread-mod-tids');
    if (holder) holder.innerHTML = '';
    setValue('thread-mod-tid', d.tid || '');
    setValue('thread-mod-digest', d.digest || '0');
    setValue('thread-mod-top', d.top || '0');
    setValue('thread-mod-hlight', d.hlight || '');
    setValue('thread-mod-bold', d.bold === '1' ? '1' : '0');
    syncColorPicker();
    var label = qs('thread-mod-target');
    if (label) label.textContent = d.subject ? d.subject : '#' + (d.tid || '');
  }

  document.addEventListener('click', function (event) {
    var t = event.target;
    if (!t || !t.closest) return;

    var opener = t.closest('[data-mod-open]');
    if (opener) {
      event.preventDefault();
      var d = opener.dataset || {};
      if (d.tid) {
        fillFromRow(d);
      } else {
        var selected = checkedBoxes();
        if (selected.length === 0) {
          window.alert('请先勾选要操作的主题，或点主题标题旁的「管理」。');
          return;
        }
        fillFromSelection(selected);
      }
      openDialog(true);
      return;
    }

    if (t.closest('[data-mod-close]') || t === dialog) {
      event.preventDefault();
      openDialog(false);
      return;
    }

    var color = t.closest('[data-mod-color]');
    if (color) {
      event.preventDefault();
      var value = color.getAttribute('data-mod-color') || '';
      setValue('thread-mod-hlight', value);
      if (/^#[0-9a-fA-F]{6}$/.test(value)) setValue('thread-mod-hlight-color', value.toUpperCase());
      return;
    }

    if (t.closest('[data-mod-clear-color]')) {
      event.preventDefault();
      setValue('thread-mod-hlight', '');
    }
  });

  document.addEventListener('input', function (event) {
    if (event.target && event.target.id === 'thread-mod-hlight-color') {
      setValue('thread-mod-hlight', (event.target.value || '').toUpperCase());
    }
  });

  document.addEventListener('change', function (event) {
    if (event.target && event.target.id === 'thread-mod-hlight') syncColorPicker();
  });

  document.addEventListener('keydown', function (event) {
    if (event.key !== 'Escape' || !dialog) return;
    if (dialog.style.display === 'block') openDialog(false);
  });

  /* 弹窗表单：至少修改一项；单条必须有 tid */
  var manageForm = document.querySelector('[data-mod-manage-form]');
  if (manageForm) {
    manageForm.addEventListener('submit', function (event) {
      var tid = (qs('thread-mod-tid') || {}).value || '';
      var holder = qs('thread-mod-tids');
      var count = tid !== '' ? 1 : holder ? holder.querySelectorAll('input[name="tids"]').length : 0;
      if (count === 0) {
        event.preventDefault();
        window.alert('没有选中任何主题，请重新选择。');
        return;
      }
      var fields = ['thread-mod-digest', 'thread-mod-top', 'thread-mod-hlight', 'thread-mod-bold'];
      var changed = tid !== '';
      if (!changed) {
        for (var i = 0; i < fields.length; i += 1) {
          var el = qs(fields[i]);
          if (el && el.value !== '') {
            changed = true;
            break;
          }
        }
      }
      if (!changed) {
        event.preventDefault();
        window.alert('至少要修改一项（精华 / 置顶 / 标题颜色 / 加粗）。');
      }
    });
  }

  /* --------------------------- 工具栏表单 --------------------------- */

  function setupForms() {
    Array.prototype.slice.call(document.querySelectorAll('[data-thread-mod-form]')).forEach(function (form) {
      setupAll(form);
      form.addEventListener('submit', function (event) {
        var checked = checkedBoxes();
        if (checked.length === 0) {
          event.preventDefault();
          window.alert('请先勾选要操作的主题。');
          return;
        }
        var submitter = event.submitter;
        var confirmText = submitter ? submitter.getAttribute('data-confirm') : null;
        if (confirmText && !window.confirm(confirmText.replace('{n}', String(checked.length)))) {
          event.preventDefault();
        }
      });
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', setupForms);
  } else {
    setupForms();
  }
})();
