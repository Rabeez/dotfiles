#!/usr/bin/env bash
# 08-security.sh — Apple Intelligence and login window preferences

# Disable Apple Intelligence
defaults_set com.apple.CloudSubscriptionFeatures.optIn "545129924" "-bool" "false"

# Login window: show username/password fields (not user list)
defaults_set com.apple.loginwindow SHOWFULLNAME "-bool" "true"
