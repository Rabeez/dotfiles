<?xml version="1.0" encoding="UTF-8"?>
<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
  <xsl:output method="html" encoding="UTF-8" indent="yes"/>
  <xsl:template match="/">
    <xsl:if test="not(xbel) or xbel//*[not(self::title or self::folder or self::bookmark)]">
      <xsl:message terminate="yes">Unexpected XBEL elements</xsl:message>
    </xsl:if>
    <H1>Bookmarks</H1><DL><p/><xsl:apply-templates select="xbel/folder | xbel/bookmark"/></DL><p/>
  </xsl:template>
  <xsl:template match="folder">
    <DT><H3><xsl:value-of select="title"/></H3></DT>
    <DL><p/><xsl:apply-templates select="folder | bookmark"/></DL><p/>
  </xsl:template>
  <xsl:template match="bookmark">
    <DT><A><xsl:attribute name="HREF"><xsl:value-of select="@href"/></xsl:attribute><xsl:value-of select="title"/></A></DT>
  </xsl:template>
</xsl:stylesheet>
