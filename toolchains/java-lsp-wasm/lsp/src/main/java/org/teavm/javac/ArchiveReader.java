/*
 *  Copyright 2025 Alexey Andreev.
 *  Licensed under the Apache License, Version 2.0
 */
package org.teavm.javac;

import java.io.Closeable;
import java.io.DataInputStream;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.zip.GZIPInputStream;

public class ArchiveReader implements Closeable {
    private final DataInputStream input;

    public ArchiveReader(InputStream input) throws IOException {
        this.input = new DataInputStream(new GZIPInputStream(input));
    }

    @Override
    public void close() throws IOException {
        input.close();
    }

    public String readNext() throws IOException {
        int nameLength;
        try {
            nameLength = input.readShort();
        } catch (EOFException e) {
            return null;
        }
        var bytes = new byte[nameLength];
        input.readFully(bytes);
        return new String(bytes, StandardCharsets.UTF_8);
    }

    public byte[] readData() throws IOException {
        byte[] data = new byte[input.readInt()];
        input.readFully(data);
        return data;
    }
}
