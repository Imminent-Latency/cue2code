/*
 *  Copyright 2025 Alexey Andreev.
 *  Licensed under the Apache License, Version 2.0
 */
package org.teavm.javac;

import java.util.Collections;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;
import javax.tools.FileObject;
import javax.tools.JavaFileManager;
import javax.tools.JavaFileObject;
import javax.tools.StandardLocation;

public class FileManagerImpl implements JavaFileManager {
    private final Map<Location, Map<String, FileData>> locations = new HashMap<>();

    public FileManagerImpl(
            Map<String, FileData> sourcePath,
            Map<String, FileData> classPath,
            Map<String, FileData> sdkPath,
            Map<String, FileData> outputFiles) {
        locations.put(StandardLocation.SOURCE_PATH, sourcePath);
        locations.put(StandardLocation.CLASS_PATH, classPath);
        locations.put(StandardLocation.CLASS_OUTPUT, outputFiles);
        locations.put(StandardLocation.PLATFORM_CLASS_PATH, sdkPath);
    }

    @Override
    public ClassLoader getClassLoader(Location location) {
        return FileManagerImpl.class.getClassLoader();
    }

    @Override
    public Iterable<JavaFileObject> list(
            Location location,
            String packageName,
            Set<JavaFileObject.Kind> kinds,
            boolean recurse) {
        var map = locations.get(location);
        if (map == null) {
            return Collections.emptyList();
        }
        var stream = map.values().stream();
        if (!packageName.isEmpty()) {
            var pathPrefix = packageName.replace('.', '/');
            stream = stream.filter(file -> {
                if (!file.path.startsWith(pathPrefix)) {
                    return false;
                }
                return file.path.length() == pathPrefix.length() || file.path.charAt(pathPrefix.length()) == '/';
            });
        }
        if (!recurse) {
            var start = packageName.isEmpty() ? 0 : packageName.length() + 1;
            stream = stream.filter(file -> file.path.indexOf('/', start) < 0);
        }
        if (kinds != null && !kinds.isEmpty()) {
            stream = stream.filter(file -> kinds.contains(file.getKind()));
        }
        return stream.collect(Collectors.toList());
    }

    @Override
    public String inferBinaryName(Location location, JavaFileObject file) {
        if (!(file instanceof FileData fileImpl)) {
            return null;
        }
        var result = fileImpl.path;
        var lastDotIndex = result.lastIndexOf('.');
        if (lastDotIndex < 0) {
            return result.replace('/', '.');
        }
        return result.substring(0, lastDotIndex).replace('/', '.');
    }

    @Override
    public boolean isSameFile(FileObject a, FileObject b) {
        return a == b;
    }

    @Override
    public boolean handleOption(String current, Iterator<String> remaining) {
        return false;
    }

    @Override
    public boolean hasLocation(Location location) {
        return locations.containsKey(location);
    }

    @Override
    public JavaFileObject getJavaFileForInput(Location location, String className, JavaFileObject.Kind kind) {
        return getFileForInput(location, "", className.replace('.', '/') + kind.extension);
    }

    @Override
    public JavaFileObject getJavaFileForOutput(
            Location location,
            String className,
            JavaFileObject.Kind kind,
            FileObject sibling) {
        return getFileForOutput(location, "", className.replace('.', '/') + kind.extension, sibling);
    }

    @Override
    public FileData getFileForInput(Location location, String packageName, String relativeName) {
        var map = locations.get(location);
        if (map == null) {
            return null;
        }
        var sb = new StringBuilder();
        if (!packageName.isEmpty()) {
            sb.append(packageName.replace('.', '/')).append('/');
        }
        var path = sb.append(relativeName).toString();
        return map.get(path);
    }

    @Override
    public FileData getFileForOutput(
            Location location,
            String packageName,
            String relativeName,
            FileObject sibling) {
        var map = locations.get(location);
        if (map == null) {
            return null;
        }
        var sb = new StringBuilder();
        if (!packageName.isEmpty()) {
            sb.append(packageName.replace('.', '/')).append('/');
        }
        var path = sb.append(relativeName).toString();
        var result = map.get(path);
        if (result == null) {
            result = new FileData();
            result.path = path;
            result.data = new byte[0];
            result.lastModified = System.currentTimeMillis();
            map.put(path, result);
        }
        return result;
    }

    @Override
    public void flush() {
    }

    @Override
    public void close() {
    }

    @Override
    public int isSupportedOption(String option) {
        return -1;
    }

    @Override
    public Iterable<Set<Location>> listLocationsForModules(Location location) {
        return List.of(Set.of(StandardLocation.PLATFORM_CLASS_PATH));
    }

    @Override
    public Location getLocationForModule(Location location, String moduleName) {
        if ("java.base".equals(moduleName)) {
            return StandardLocation.PLATFORM_CLASS_PATH;
        }
        return null;
    }

    @Override
    public Location getLocationForModule(Location location, JavaFileObject fo) {
        if (!(fo instanceof FileData fileImpl)) {
            return null;
        }
        if (fileImpl.isJavaBase) {
            return StandardLocation.PLATFORM_CLASS_PATH;
        }
        return null;
    }

    @Override
    public String inferModuleName(Location location) {
        return location == StandardLocation.PLATFORM_CLASS_PATH ? "java.base" : null;
    }
}
