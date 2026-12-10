/*
 *  Copyright 2025 Alexey Andreev.
 *  Licensed under the Apache License, Version 2.0
 */
package org.teavm.classlib.java.net;

import java.net.URL;

public class TURLClassLoader extends ClassLoader {
    public TURLClassLoader(URL[] urls, ClassLoader parent) {
        super(parent);
    }
}
