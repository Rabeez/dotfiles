import sublime
import sublime_plugin


def plugin_loaded():
    # Minimap visibility is window state, not a user preference.
    for window in sublime.windows():
        window.set_minimap_visible(False)


class MinimalChrome(sublime_plugin.EventListener):
    def on_new_window(self, window):
        window.set_minimap_visible(False)
