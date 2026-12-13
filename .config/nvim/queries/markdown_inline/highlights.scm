; extends

((emphasis . (emphasis_delimiter) @_delimiter) @markdown.asterisk
  (#eq? @_delimiter "*")
  (#set! priority 101))

((emphasis . (emphasis_delimiter) @_delimiter) @markdown.underscore
  (#eq? @_delimiter "_")
  (#set! priority 101))
