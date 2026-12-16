// Package safefile handles private inputs and atomic file replacement.
package safefile

import (
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"syscall"
)

func ReadPrivate(path string, max int64) ([]byte, error) {
	f, err := os.OpenFile(path, os.O_RDONLY|syscall.O_NOFOLLOW|syscall.O_NONBLOCK, 0)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	s, err := f.Stat()
	if err != nil {
		return nil, err
	}
	owner, ok := s.Sys().(*syscall.Stat_t)
	if !ok || int(owner.Uid) != os.Getuid() || !s.Mode().IsRegular() || s.Mode().Perm()&0077 != 0 || s.Size() > max {
		return nil, errors.New("expected a user-owned private regular file")
	}
	data, err := io.ReadAll(io.LimitReader(f, max+1))
	if int64(len(data)) > max {
		return nil, errors.New("private input exceeds size limit")
	}
	return data, err
}

func WriteAtomic(path string, data []byte) error {
	f, e := os.CreateTemp(filepath.Dir(path), ".dotbackup-")
	if e != nil {
		return e
	}
	tmp := f.Name()
	defer os.Remove(tmp)
	if _, e = f.Write(data); e != nil {
		_ = f.Close()
		return e
	}
	if e = f.Sync(); e != nil {
		_ = f.Close()
		return e
	}
	if e = f.Close(); e != nil {
		return e
	}
	return os.Rename(tmp, path)
}

func ReadBounded(path string, max int64) ([]byte, error) {
	f, e := os.Open(path)
	if e != nil {
		return nil, e
	}
	defer f.Close()
	s, e := f.Stat()
	if e != nil || !s.Mode().IsRegular() || s.Size() > max {
		return nil, errors.New("invalid input file")
	}
	data, e := io.ReadAll(io.LimitReader(f, max+1))
	if e != nil || int64(len(data)) > max {
		return nil, errors.New("incomplete or oversized input file")
	}
	return data, nil
}

func ReplaceRegular(path string, data []byte) error {
	if st, e := os.Lstat(path); e == nil && !st.Mode().IsRegular() || e != nil && !errors.Is(e, fs.ErrNotExist) {
		return errors.New("refusing to replace a non-regular file")
	}
	return WriteAtomic(path, data)
}
