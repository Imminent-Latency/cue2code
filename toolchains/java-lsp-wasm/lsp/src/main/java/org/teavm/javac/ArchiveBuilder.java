/*
 *  Copyright 2025 Alexey Andreev.
 *  Licensed under the Apache License, Version 2.0
 */
package org.teavm.javac;

import java.io.Closeable;
import java.io.DataOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.zip.GZIPOutputStream;

public class ArchiveBuilder implements Closeable {
    private final DataOutputStream output;

    public ArchiveBuilder(OutputStream output) throws IOException {
        this.output = new DataOutputStream(new GZIPOutputStream(output));
    }

    @Override
    public void close() throws IOException {
        output.close();
    }

    public void append(String entryName, byte[] data) throws IOException {
        var name = entryName.getBytes(StandardCharsets.UTF_8);
        output.writeShort(name.length);
        output.write(name);
        output.writeInt(data.length);
        output.write(data);
    }
}
