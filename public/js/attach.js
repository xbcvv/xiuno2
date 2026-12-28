/**
 * 附件上传控件（对应 `src/views/attach.tsx` 的 AttachUploader）。
 *
 * 行为：
 * - 选择文件后立刻逐个 POST 到 `/attach-create`（multipart，带 `_csrf`），
 *   成功项进入待提交列表，aid 写进隐藏字段 `attach_aids`；
 * - 单个文件失败只影响该文件，其余继续；
 * - 不依赖任何第三方库，禁用 JS 时控件退化为「无附件上传」，正文照常提交。
 */
(function () {
  'use strict';

  function csrfOf(root) {
    var form = root.closest('form');
    var input = form ? form.querySelector('input[name="_csrf"]') : null;
    return input ? input.value : '';
  }

  function aidsInputOf(root) {
    return root.querySelector('.attach-aids');
  }

  function pendingListOf(root) {
    return root.querySelector('.attach-pending');
  }

  function addAid(root, aid) {
    var input = aidsInputOf(root);
    if (!input) return;
    var current = input.value ? input.value.split(',').filter(Boolean) : [];
    if (current.indexOf(String(aid)) === -1) current.push(String(aid));
    input.value = current.join(',');
  }

  function removeAid(root, aid) {
    var input = aidsInputOf(root);
    if (!input) return;
    input.value = (input.value ? input.value.split(',') : [])
      .filter(function (item) {
        return item !== String(aid);
      })
      .join(',');
  }

  function showMessage(root, text, isError) {
    var box = root.querySelector('.attach-message');
    if (!box) {
      box = document.createElement('div');
      box.className = 'attach-message small mt-2';
      root.appendChild(box);
    }
    box.textContent = text;
    box.className = 'attach-message small mt-2 ' + (isError ? 'text-danger' : 'text-muted');
  }

  function renderItem(root, item) {
    var list = pendingListOf(root);
    if (!list) return;
    var li = document.createElement('li');
    li.className = 'attach-pending-item';
    li.setAttribute('data-aid', String(item.aid));

    var icon = document.createElement('i');
    icon.className = 'icon ' + (item.isImage ? 'icon-picture-o' : 'icon-file-o');
    li.appendChild(icon);
    li.appendChild(document.createTextNode(' '));

    var link = document.createElement('a');
    link.href = item.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = item.name;
    li.appendChild(link);

    var size = document.createElement('span');
    size.className = 'text-muted ml-2';
    size.textContent = item.sizeText;
    li.appendChild(size);

    var remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'btn btn-link btn-sm text-danger p-0 ml-2';
    remove.textContent = '移除';
    remove.addEventListener('click', function () {
      removeAid(root, item.aid);
      li.remove();
    });
    li.appendChild(remove);

    list.appendChild(li);
  }

  function uploadOne(root, file) {
    var body = new FormData();
    body.append('_csrf', csrfOf(root));
    body.append('file', file, file.name);

    return fetch(root.getAttribute('data-upload-url') || '/attach-create', {
      method: 'POST',
      body: body,
      credentials: 'same-origin',
    })
      .then(function (res) {
        return res.json().then(function (data) {
          if (!res.ok || !data || data.ok !== true) {
            throw new Error((data && data.error) || '上传失败');
          }
          return data;
        });
      })
      .then(function (data) {
        addAid(root, data.aid);
        renderItem(root, data);
      })
      .catch(function (err) {
        showMessage(root, (file.name || '文件') + '：' + (err && err.message ? err.message : '上传失败'), true);
      });
  }

  function setup(root) {
    if (root.getAttribute('data-attach-ready') === '1') return;
    root.setAttribute('data-attach-ready', '1');

    var input = root.querySelector('.attach-file-input');
    if (!input) return;

    input.addEventListener('change', function () {
      var files = Array.prototype.slice.call(input.files || []);
      input.value = '';
      if (files.length === 0) return;
      showMessage(root, '正在上传 ' + files.length + ' 个文件…', false);
      // 串行上传：避免一次打满连接，也让进度顺序与选择顺序一致
      files.reduce(function (prev, file) {
        return prev.then(function () {
          return uploadOne(root, file);
        });
      }, Promise.resolve()).then(function () {
        showMessage(root, '上传完成，点「提交」后附件才挂到帖子。', false);
      });
    });
  }

  function init() {
    document.querySelectorAll('.attach-uploader').forEach(setup);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
