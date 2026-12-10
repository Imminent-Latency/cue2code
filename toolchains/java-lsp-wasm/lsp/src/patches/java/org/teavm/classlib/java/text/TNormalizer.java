/*
 *  Copyright 2025 Alexey Andreev.
 *  Licensed under the Apache License, Version 2.0
 */
package org.teavm.classlib.java.text;

public final class TNormalizer {
    public enum Form {
        NFD,
        NFC,
        NFKD,
        NFKC
    }

    public static boolean isNormalized(CharSequence csq, Form form) {
        return true;
    }

    public static String normalize(CharSequence csq, Form form) {
        return csq.toString();
    }
}
