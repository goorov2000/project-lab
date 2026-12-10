function append(group, key, task) {
  const members = group.get(key);
  if (members) members.push(task);
  else group.set(key, [task]);
}

export function indexTasks(tasks) {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const children = new Map();
  const roots = new Map();
  const archives = new Map();
  for (const task of tasks) {
    if (task.archivedAt) append(archives, task.columnId, task);
    else if (task.parentId === null) append(roots, task.columnId, task);
    else append(children, task.parentId, task);
  }

  const order = (left, right) => Number(right.pinned) - Number(left.pinned)
    || left.position - right.position || left.id - right.id;
  for (const groups of [children, roots]) {
    for (const group of groups.values()) group.sort(order);
  }
  for (const group of archives.values()) {
    group.sort((left, right) => right.archivedAt.localeCompare(left.archivedAt) || right.id - left.id);
  }

  const active = new Set();
  for (const tasksInColumn of roots.values()) {
    const stack = tasksInColumn.slice();
    while (stack.length) {
      const task = stack.pop();
      if (active.has(task.id)) continue;
      active.add(task.id);
      for (const child of children.get(task.id) ?? []) stack.push(child);
    }
  }
  return { byId, children, roots, archives, active };
}

export function visibleBranch(root, children, collapsed, draft) {
  const rows = [];
  const stack = [{ task: root, level: 0 }];
  while (stack.length) {
    const { task, level, draftParent, lastSibling } = stack.pop();
    if (draftParent) {
      rows.push({ draftParent, level });
      continue;
    }
    if (level) rows.push({ task, level, lastSibling });
    if (collapsed.has(task.id)) continue;
    if (draft?.parentId === task.id) {
      stack.push({ draftParent: task, level: level + 1 });
    }
    const descendants = children.get(task.id) ?? [];
    for (let index = descendants.length - 1; index >= 0; index--) {
      stack.push({
        task: descendants[index],
        level: level + 1,
        lastSibling: index === descendants.length - 1 && draft?.parentId !== task.id,
      });
    }
  }
  return rows;
}

export function isInsideTask(id, ancestorId, byId) {
  for (let task = byId.get(id); task; task = byId.get(task.parentId)) {
    if (task.id === ancestorId) return true;
  }
  return false;
}
