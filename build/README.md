# Build

Converts the Markdown source to xml2rfc v3 XML, then renders text and HTML.

```
pip install markdown-it-py xml2rfc
python3 build/md2rfc.py draft-sato-ssf-agent-suspension-framework.md build/meta.json draft-sato-ssf-agent-suspension-framework-00.xml
xml2rfc --v3 --text --html draft-sato-ssf-agent-suspension-framework-00.xml
```

Bump the version in `build/meta.json` (`docName` and `date`) and in the output file names for each new revision.
