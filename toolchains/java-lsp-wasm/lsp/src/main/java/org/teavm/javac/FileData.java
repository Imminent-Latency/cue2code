/*
 *  Copyright 2025 Alexey Andreev.
 *  Licensed under the Apache License, Version 2.0
 */
package org.teavm.javac;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.io.OutputStreamWriter;
import java.io.Reader;
import java.io.Writer;
import java.net.URI;
import java.net.URISyntaxException;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;
import javax.lang.model.element.Modifier;
import javax.lang.model.element.NestingKind;
import javax.tools.JavaFileObject;

public class FileData implements JavaFileObject {
    private static final Map<String, Kind> kindByExtension = new HashMap<>();
    public String path;
    public String realPath;
    public byte[] data = new byte[0];
    public long lastModified;
    public boolean isJavaBase;

    static {
        for (var kind : Kind.values()) {
            if (!kind.extension.isEmpty()) {
                kindByExtension.put(kind.extension, kind);
            }
        }
    }

    public FileData() {
    }

    public String getRealPath() {
        return realPath != null ? realPath : path;
    }

    @Override
    public Kind getKind() {
        var index = path.lastIndexOf('.');
        if (index < 0) {
            return Kind.OTHER;
        }
        var result = kindByExtension.get(path.substring(index));
        return result == null ? Kind.OTHER : result;
    }

    @Override
    public boolean isNameCompatible(String simpleName, Kind kind) {
        var expected = simpleName.replace('.', '/') + kind.extension;
        return path.equals(expected) || path.endsWith("/" + expected);
    }

    @Override
    public NestingKind getNestingKind() {
        return null;
    }

    @Override
    public Modifier getAccessLevel() {
        return null;
    }

    @Override
    public URI toUri() {
        try {
            return new URI("file", "", "/files/project/" + getRealPath(), null);
        } catch (URISyntaxException e) {
            throw new RuntimeException(e);
        }
    }

    @Override
    public String getName() {
        return getRealPath();
    }

    @Override
    public InputStream openInputStream() {
        return new ByteArrayInputStream(data);
    }

    @Override
    public OutputStream openOutputStream() {
        return new ByteArrayOutputStream() {
            @Override
            public void close() throws IOException {
                super.close();
                data = toByteArray();
                lastModified = System.currentTimeMillis();
            }
        };
    }

    @Override
    public Reader openReader(boolean ignoreEncodingErrors) {
        return new InputStreamReader(openInputStream(), StandardCharsets.UTF_8);
    }

    @Override
    public CharSequence getCharContent(boolean ignoreEncodingErrors) {
        return new String(data, StandardCharsets.UTF_8);
    }

    @Override
    public Writer openWriter() {
        return new OutputStreamWriter(openOutputStream(), StandardCharsets.UTF_8);
    }

    @Override
    public long getLastModified() {
        return lastModified;
    }

    @Override
    public boolean delete() {
        return false;
    }
}
