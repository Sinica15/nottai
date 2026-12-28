# ADR 0004: Notes, ideas and references share one typed table
The brief lists Idea/Reference as entities. They have identical fields and lifecycle (an idea becomes a note, a reference becomes an idea), so `notes.kind` distinguishes them; conversions are cheap and relations stay valid. Revisit if kinds diverge in fields.
