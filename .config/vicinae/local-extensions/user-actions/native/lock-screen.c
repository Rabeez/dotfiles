// Use the same macOS login.framework entry point as Vicinae's built-in Lock Session.
extern void SACLockScreenImmediate(void);

int main(void) {
    SACLockScreenImmediate();
    return 0;
}
