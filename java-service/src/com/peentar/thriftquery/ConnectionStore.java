package com.peentar.thriftquery;

import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.SecretKey;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.LinkOption;
import java.security.SecureRandom;
import java.sql.Connection;
import java.sql.DriverManager;
import java.util.LinkedHashMap;
import java.util.Map;

/** Encrypted SQLite profiles. Keep the database and its key together when backing up. */
public final class ConnectionStore {
    private static final SecureRandom RANDOM = new SecureRandom();
    private final Path database;
    private final SecretKey key;
    private final CredentialKey localKey;
    private final String ownerId;

    ConnectionStore(Path directory, Actor actor) { this(directory, java.util.Objects.requireNonNull(actor).ownerKey()); }

    public ConnectionStore(Path directory, String ownerId) {
        this(directory, ownerId, null, false);
    }

    ConnectionStore(Path directory, Actor actor, CredentialKey key) {
        this(directory, java.util.Objects.requireNonNull(actor).ownerKey(), key, true);
    }

    private ConnectionStore(Path directory, String ownerId, CredentialKey suppliedKey, boolean local) {
        this.ownerId = Actor.validOwnerKey(ownerId);
        this.localKey = local ? suppliedKey : null;
        synchronized (ConnectionStore.class) {
            database = directory.toAbsolutePath().normalize().resolve("gridbase.sqlite");
            Path keyFile = database.resolveSibling("credentials.key");
            try {
                Class.forName("org.sqlite.JDBC");
                PrivateFiles.createDirectory(database.getParent());
                PrivateFiles.databasePaths(database); // Permission errors must not generate or change key material.
                if (local) {
                    if (!LocalWorkspace.validate(database.getParent(), suppliedKey).ownerKey().equals(this.ownerId)) throw new StoreException();
                    key = suppliedKey.secretKey();
                } else {
                    if (Files.exists(database.resolveSibling("local-workspace.json"), LinkOption.NOFOLLOW_LINKS)) throw new StoreException();
                    if (!Files.exists(keyFile, LinkOption.NOFOLLOW_LINKS)) {
                        if (Files.exists(database, LinkOption.NOFOLLOW_LINKS)) throw new StoreException();
                        byte[] generated = new byte[32];
                        RANDOM.nextBytes(generated);
                        try (var channel = PrivateFiles.createNewFile(keyFile)) {
                            var bytes = ByteBuffer.wrap(generated);
                            while (bytes.hasRemaining()) channel.write(bytes);
                            channel.force(true);
                        }
                    }
                    PrivateFiles.createFileExisting(keyFile);
                    byte[] bytes;
                    try (var channel = java.nio.channels.FileChannel.open(keyFile, java.nio.file.StandardOpenOption.READ, LinkOption.NOFOLLOW_LINKS)) {
                        var buffer = ByteBuffer.allocate(33);
                        while (buffer.hasRemaining() && channel.read(buffer) != -1) { }
                        if (buffer.position() != 32) throw new StoreException();
                        bytes = java.util.Arrays.copyOf(buffer.array(), 32);
                    }
                    key = new CredentialKey(bytes).secretKey();
                }
                PrivateFiles.database(database);
                try (Connection connection = open(); var statement = connection.createStatement()) {
                    try (var version = statement.executeQuery("PRAGMA user_version")) {
                        if (version.next() && version.getInt(1) > 2) throw new StoreException();
                    }
                    statement.executeUpdate("CREATE TABLE IF NOT EXISTS connections (id TEXT PRIMARY KEY NOT NULL, settings BLOB NOT NULL)");
                    boolean hasOwner = false;
                    try (var columns = statement.executeQuery("PRAGMA table_info(connections)")) {
                        while (columns.next()) if (columns.getString("name").equals("owner_id")) hasOwner = true;
                    }
                    if (!hasOwner) statement.executeUpdate("ALTER TABLE connections ADD COLUMN owner_id TEXT");
                    statement.executeUpdate("CREATE INDEX IF NOT EXISTS connections_owner ON connections(owner_id)");
                    statement.executeUpdate("CREATE UNIQUE INDEX IF NOT EXISTS connections_owner_id ON connections(owner_id,id)");
                    statement.executeUpdate("CREATE TABLE IF NOT EXISTS connection_groups (owner_id TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL, name_key TEXT NOT NULL, PRIMARY KEY(owner_id,id), UNIQUE(owner_id,name_key))");
                    statement.executeUpdate("CREATE TABLE IF NOT EXISTS connection_group_memberships (owner_id TEXT NOT NULL, connection_id TEXT NOT NULL, group_id TEXT NOT NULL, PRIMARY KEY(owner_id,connection_id), FOREIGN KEY(owner_id,connection_id) REFERENCES connections(owner_id,id) ON DELETE CASCADE, FOREIGN KEY(owner_id,group_id) REFERENCES connection_groups(owner_id,id) ON DELETE CASCADE)");
                    statement.executeUpdate("CREATE TABLE IF NOT EXISTS saved_consoles (owner_id TEXT NOT NULL, id TEXT NOT NULL, payload BLOB NOT NULL, revision INTEGER NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY(owner_id,id))");
                    statement.executeUpdate("PRAGMA user_version=2");
                }
            } catch (Exception error) { throw new StoreException(); }
        }
    }

    public synchronized Map<String, ConnectionSettings> load() {
        Map<String, ConnectionSettings> settings = new LinkedHashMap<>();
        try (Connection connection = open(); var statement = connection.prepareStatement("SELECT id, settings FROM connections WHERE owner_id=? ORDER BY rowid")) {
            statement.setString(1, ownerId);
            try (var rows = statement.executeQuery()) {
                while (rows.next()) {
                    String id = rows.getString(1);
                    if (!id.matches("[a-zA-Z0-9_-]{1,100}")) throw new StoreException();
                    settings.put(id, ConnectionSettings.fromStoredJson(decrypt(aad(id), rows.getBytes(2))));
                }
            }
            return settings;
        } catch (Exception error) { throw new StoreException(); }
    }

    public synchronized void save(String id, ConnectionSettings settings) {
        try (Connection connection = open(); var statement = connection.prepareStatement(
                "INSERT INTO connections (id, settings, owner_id) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET settings=excluded.settings WHERE connections.owner_id=excluded.owner_id")) {
            statement.setString(1, id);
            statement.setBytes(2, encrypt(aad(id), settings.toJson()));
            statement.setString(3, ownerId);
            if (statement.executeUpdate() != 1) throw new ConnectionRegistry.UnknownConnectionException();
        } catch (ConnectionRegistry.UnknownConnectionException foreign) { throw foreign; } catch (Exception error) { throw new StoreException(); }
    }

    public synchronized void delete(String id) {
        groupTransaction(connection -> {
            for (SavedConsole document : readConsoles(connection)) {
                if (id.equals(document.connectionId())) writeConsole(connection, new SavedConsole(document.id(), document.name(), document.sql(), null,
                        document.revision() + 1, System.currentTimeMillis()));
            }
            try (var statement = connection.prepareStatement("DELETE FROM connections WHERE id=? AND owner_id=?")) {
                statement.setString(1, id); statement.setString(2, ownerId); statement.executeUpdate();
            }
            return null;
        });
    }

    public java.util.List<SavedConsole> savedConsoles() {
        return groupTransaction(this::readConsoles);
    }

    private java.util.List<SavedConsole> readConsoles(Connection connection) throws Exception {
        var documents = new java.util.ArrayList<SavedConsole>();
        try (var sql = connection.prepareStatement("SELECT id,payload,revision,updated_at FROM saved_consoles WHERE owner_id=? ORDER BY updated_at DESC,id")) {
            sql.setString(1, ownerId);
            try (var rows = sql.executeQuery()) {
                while (rows.next()) documents.add(decodeConsole(rows.getString(1), rows.getBytes(2), rows.getLong(3), rows.getLong(4)));
            }
        }
        return java.util.List.copyOf(documents);
    }

    public SavedConsole savedConsole(String id) {
        SavedConsole.validId(id);
        return groupTransaction(connection -> {
            SavedConsole document = findConsole(connection, id);
            if (document == null) throw new SavedConsole.NotFound();
            return document;
        });
    }

    public SavedConsole saveConsole(String id, String name, String sql, String connectionId, long expectedRevision) {
        SavedConsole.validId(id);
        if (expectedRevision < 0 || expectedRevision >= SavedConsole.MAX_REVISION) throw new IllegalArgumentException();
        SavedConsole candidate = new SavedConsole(id, name, sql, connectionId, expectedRevision + 1, System.currentTimeMillis());
        return groupTransaction(connection -> {
            SavedConsole current = findConsole(connection, id);
            if (current == null && expectedRevision != 0) throw new SavedConsole.NotFound();
            if (current != null && current.revision() != expectedRevision) throw new SavedConsole.Conflict();
            if (connectionId != null) requireGroupTarget(connection, "connections", connectionId);
            if (current == null) {
                try (var query = connection.prepareStatement("SELECT count(*) FROM saved_consoles WHERE owner_id=?")) {
                    query.setString(1, ownerId);
                    try (var rows = query.executeQuery()) { if (rows.next() && rows.getInt(1) >= 100) throw new IllegalArgumentException("Maksimal 100 console tersimpan."); }
                }
            }
            writeConsole(connection, candidate);
            return candidate;
        });
    }

    public void deleteSavedConsole(String id, long expectedRevision) {
        SavedConsole.validId(id);
        if (expectedRevision < 1 || expectedRevision > SavedConsole.MAX_REVISION) throw new IllegalArgumentException();
        groupTransaction(connection -> {
            SavedConsole current = findConsole(connection, id);
            if (current == null) throw new SavedConsole.NotFound();
            if (current.revision() != expectedRevision) throw new SavedConsole.Conflict();
            try (var sql = connection.prepareStatement("DELETE FROM saved_consoles WHERE owner_id=? AND id=?")) {
                sql.setString(1, ownerId); sql.setString(2, id); sql.executeUpdate();
            }
            return null;
        });
    }

    private SavedConsole findConsole(Connection connection, String id) throws Exception {
        try (var sql = connection.prepareStatement("SELECT payload,revision,updated_at FROM saved_consoles WHERE owner_id=? AND id=?")) {
            sql.setString(1, ownerId); sql.setString(2, id);
            try (var rows = sql.executeQuery()) { return rows.next() ? decodeConsole(id, rows.getBytes(1), rows.getLong(2), rows.getLong(3)) : null; }
        }
    }

    private String consoleAad(String id) { return ownerId + "\0saved-console\0" + id; }
    private SavedConsole decodeConsole(String id, byte[] payload, long revision, long updatedAt) throws Exception {
        SavedConsole document = SavedConsole.fromJson(decrypt(consoleAad(id), payload));
        if (!document.id().equals(id) || document.revision() != revision || document.updatedAt() != updatedAt) throw new StoreException();
        return document;
    }
    private void writeConsole(Connection connection, SavedConsole document) throws Exception {
        try (var sql = connection.prepareStatement("INSERT INTO saved_consoles(owner_id,id,payload,revision,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(owner_id,id) DO UPDATE SET payload=excluded.payload,revision=excluded.revision,updated_at=excluded.updated_at")) {
            sql.setString(1, ownerId); sql.setString(2, document.id()); sql.setBytes(3, encrypt(consoleAad(document.id()), document.toJson()));
            sql.setLong(4, document.revision()); sql.setLong(5, document.updatedAt()); sql.executeUpdate();
        }
    }

    public boolean canWrite(String id) {
        try (Connection connection = open(); var statement = connection.prepareStatement("SELECT owner_id FROM connections WHERE id=?")) {
            statement.setString(1, id);
            try (var rows = statement.executeQuery()) { return !rows.next() || ownerId.equals(rows.getString(1)); }
        } catch (Exception error) { throw new StoreException(); }
    }

    public record GroupSnapshot(java.util.List<ConnectionGroup> groups, Map<String, String> memberships) {
        public GroupSnapshot { groups = java.util.List.copyOf(groups); memberships = Map.copyOf(memberships); }
        public String toJson() {
            return "{\"groups\":[" + groups.stream().map(ConnectionGroup::toJson).collect(java.util.stream.Collectors.joining(","))
                    + "],\"memberships\":[" + memberships.entrySet().stream().sorted(Map.Entry.comparingByKey()).map(entry ->
                    "{\"connectionId\":" + JsonUtil.quote(entry.getKey()) + ",\"groupId\":" + JsonUtil.quote(entry.getValue()) + "}")
                    .collect(java.util.stream.Collectors.joining(",")) + "]}";
        }
    }

    public GroupSnapshot groups() {
        return groupTransaction(connection -> {
            var groups = new java.util.ArrayList<ConnectionGroup>();
            var members = new LinkedHashMap<String, String>();
            try (var sql = connection.prepareStatement("SELECT id,name FROM connection_groups WHERE owner_id=? ORDER BY name_key,id")) {
                sql.setString(1, ownerId);
                try (var rows = sql.executeQuery()) { while (rows.next()) groups.add(new ConnectionGroup(rows.getString(1), rows.getString(2))); }
            }
            try (var sql = connection.prepareStatement("SELECT m.connection_id,m.group_id FROM connection_group_memberships m JOIN connections c ON c.owner_id=m.owner_id AND c.id=m.connection_id JOIN connection_groups g ON g.owner_id=m.owner_id AND g.id=m.group_id WHERE m.owner_id=?")) {
                sql.setString(1, ownerId);
                try (var rows = sql.executeQuery()) { while (rows.next()) members.put(rows.getString(1), rows.getString(2)); }
            }
            return new GroupSnapshot(groups, members);
        });
    }

    public ConnectionGroup createGroup(String name) {
        ConnectionGroup group = new ConnectionGroup(java.util.UUID.randomUUID().toString(), name);
        return groupTransaction(connection -> {
            try (var sql = connection.prepareStatement("SELECT count(*) FROM connection_groups WHERE owner_id=?")) {
                sql.setString(1, ownerId);
                try (var rows = sql.executeQuery()) { if (rows.next() && rows.getInt(1) >= 50) throw new IllegalArgumentException("Maksimal 50 group."); }
            }
            uniqueGroupName(connection, group.name(), null);
            try (var sql = connection.prepareStatement("INSERT INTO connection_groups(owner_id,id,name,name_key) VALUES(?,?,?,?)")) {
                sql.setString(1, ownerId); sql.setString(2, group.id()); sql.setString(3, group.name()); sql.setString(4, ConnectionGroup.nameKey(group.name())); sql.executeUpdate();
            }
            return group;
        });
    }

    public ConnectionGroup renameGroup(String id, String name) {
        ConnectionGroup group = new ConnectionGroup(id, name);
        return groupTransaction(connection -> {
            requireGroupTarget(connection, "connection_groups", id);
            uniqueGroupName(connection, group.name(), id);
            try (var sql = connection.prepareStatement("UPDATE connection_groups SET name=?,name_key=? WHERE owner_id=? AND id=?")) {
                sql.setString(1, group.name()); sql.setString(2, ConnectionGroup.nameKey(group.name())); sql.setString(3, ownerId); sql.setString(4, id); sql.executeUpdate();
            }
            return group;
        });
    }

    public void deleteGroup(String id) {
        ConnectionGroup.validId(id);
        groupTransaction(connection -> {
            requireGroupTarget(connection, "connection_groups", id);
            try (var sql = connection.prepareStatement("DELETE FROM connection_groups WHERE owner_id=? AND id=?")) {
                sql.setString(1, ownerId); sql.setString(2, id); sql.executeUpdate();
            }
            return null;
        });
    }

    public void assignGroup(String connectionId, String groupId) {
        ConnectionGroup.validId(connectionId);
        if (groupId != null) ConnectionGroup.validId(groupId);
        groupTransaction(connection -> {
            requireGroupTarget(connection, "connections", connectionId);
            if (groupId != null) requireGroupTarget(connection, "connection_groups", groupId);
            try (var sql = connection.prepareStatement("DELETE FROM connection_group_memberships WHERE owner_id=? AND connection_id=?")) {
                sql.setString(1, ownerId); sql.setString(2, connectionId); sql.executeUpdate();
            }
            if (groupId != null) try (var sql = connection.prepareStatement("INSERT INTO connection_group_memberships(owner_id,connection_id,group_id) VALUES(?,?,?)")) {
                sql.setString(1, ownerId); sql.setString(2, connectionId); sql.setString(3, groupId); sql.executeUpdate();
            }
            return null;
        });
    }

    private void requireGroupTarget(Connection connection, String table, String id) throws Exception {
        // Table comes only from the two literal callers above, never request data.
        try (var sql = connection.prepareStatement("SELECT 1 FROM " + table + " WHERE owner_id=? AND id=?")) {
            sql.setString(1, ownerId); sql.setString(2, id);
            try (var rows = sql.executeQuery()) { if (!rows.next()) throw new ConnectionRegistry.UnknownConnectionException(); }
        }
    }

    private void uniqueGroupName(Connection connection, String name, String exceptId) throws Exception {
        try (var sql = connection.prepareStatement("SELECT id FROM connection_groups WHERE owner_id=? AND name_key=?")) {
            sql.setString(1, ownerId); sql.setString(2, ConnectionGroup.nameKey(name));
            try (var rows = sql.executeQuery()) {
                if (rows.next() && !rows.getString(1).equals(exceptId)) throw new IllegalArgumentException("Nama group sudah digunakan.");
            }
        }
    }

    @FunctionalInterface private interface GroupWork<T> { T run(Connection connection) throws Exception; }
    private <T> T groupTransaction(GroupWork<T> work) {
        try (Connection connection = open(); var transaction = connection.createStatement()) {
            transaction.execute("BEGIN IMMEDIATE");
            try { T result = work.run(connection); transaction.execute("COMMIT"); return result; }
            catch (Exception failure) { transaction.execute("ROLLBACK"); throw failure; }
        } catch (ConnectionRegistry.UnknownConnectionException | SavedConsole.NotFound | SavedConsole.Conflict | IllegalArgumentException expected) { throw expected; }
        catch (Exception failure) { throw new StoreException(); }
    }

    /** Trusted startup migration only. Old ciphertext uses connection-ID AAD. */
    public static void migrateLegacy(Path directory, String targetOwner) {
        GitHubAuth.validId(targetOwner); // Legacy assignment remains a GitHub-only startup operation.
        ConnectionStore store = new ConnectionStore(directory, targetOwner);
        synchronized (ConnectionStore.class) {
            try (Connection connection = store.open()) {
                connection.setAutoCommit(false);
                try {
                    Map<String, byte[]> migrated = new LinkedHashMap<>();
                    try (var sql = connection.createStatement(); var rows = sql.executeQuery("SELECT id, settings FROM connections WHERE owner_id IS NULL")) {
                        while (rows.next()) {
                            String id = rows.getString(1);
                            if (!id.matches("[a-zA-Z0-9_-]{1,100}")) throw new StoreException();
                            String json = store.decrypt(id, rows.getBytes(2));
                            ConnectionSettings.fromJson(json); // Reject corrupt profiles before committing any assignment.
                            migrated.put(id, store.encrypt(store.aad(id), json));
                        }
                    }
                    try (var update = connection.prepareStatement("UPDATE connections SET owner_id=?, settings=? WHERE id=? AND owner_id IS NULL")) {
                        for (var entry : migrated.entrySet()) {
                            update.setString(1, store.ownerId); update.setBytes(2, entry.getValue()); update.setString(3, entry.getKey()); update.executeUpdate();
                        }
                    }
                    connection.commit();
                } catch (Exception error) { connection.rollback(); throw error; }
            } catch (Exception error) { throw new StoreException(); }
        }
    }

    private String aad(String id) { return ownerId + "\0" + id; }

    private Connection open() throws Exception {
        if (localKey != null && !LocalWorkspace.validate(database.getParent(), localKey).ownerKey().equals(ownerId)) throw new StoreException();
        PrivateFiles.databaseExisting(database);
        Connection connection = DriverManager.getConnection("jdbc:sqlite:" + database, PrivateFiles.sqliteExistingOptions());
        try (var statement = connection.createStatement()) {
            statement.execute("PRAGMA busy_timeout=5000");
            statement.execute("PRAGMA foreign_keys=ON");
        } catch (Exception error) { connection.close(); throw error; }
        return connection;
    }

    private byte[] encrypt(String id, String value) throws Exception {
        byte[] nonce = new byte[12]; RANDOM.nextBytes(nonce);
        Cipher cipher = cipher(Cipher.ENCRYPT_MODE, id, nonce);
        byte[] ciphertext = cipher.doFinal(value.getBytes(StandardCharsets.UTF_8));
        return ByteBuffer.allocate(nonce.length + ciphertext.length).put(nonce).put(ciphertext).array();
    }

    private String decrypt(String id, byte[] value) throws Exception {
        if (value.length < 28) throw new StoreException();
        ByteBuffer buffer = ByteBuffer.wrap(value);
        byte[] nonce = new byte[12]; buffer.get(nonce);
        byte[] ciphertext = new byte[buffer.remaining()]; buffer.get(ciphertext);
        return new String(cipher(Cipher.DECRYPT_MODE, id, nonce).doFinal(ciphertext), StandardCharsets.UTF_8);
    }

    private Cipher cipher(int mode, String id, byte[] nonce) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(mode, key, new GCMParameterSpec(128, nonce));
        cipher.updateAAD(id.getBytes(StandardCharsets.UTF_8));
        return cipher;
    }

    public static final class StoreException extends RuntimeException {
        StoreException() { super("Penyimpanan konfigurasi tidak tersedia. Periksa izin privat volume data dan kunci kredensial; jangan ganti data atau kunci yang ada."); }
    }
}
