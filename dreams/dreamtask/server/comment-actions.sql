ALTER TABLE comments RENAME TO old_comments;
CREATE TABLE comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  author_id INTEGER NOT NULL REFERENCES users(id),
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
) STRICT;
INSERT INTO comments (id, task_id, author_id, body, created_at)
SELECT id, task_id, author_id, body, created_at FROM old_comments;
DROP TABLE old_comments;
CREATE INDEX comments_by_task ON comments(task_id, id);

CREATE TABLE comment_likes (
  comment_id INTEGER NOT NULL REFERENCES comments(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  PRIMARY KEY (comment_id, user_id)
) STRICT;
