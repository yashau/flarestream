-- DMM title searches read the largest torrents of a few title keys. Indexing (title_key, size)
-- lets each key be read in size order and stop at the limit, instead of reading every row of
-- the title and sorting them. No query narrows by year in SQL (the dmm source filters years
-- after the read), so year leaves the index; the row's hash is part of every index entry.
DROP INDEX IF EXISTS dmm_torrents_title_key;

CREATE INDEX dmm_torrents_title_size ON dmm_torrents (title_key, size DESC);
