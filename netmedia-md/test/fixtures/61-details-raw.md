# Details forms that stay raw

<details class="note">
<summary>Has another attribute</summary>

Body of a details with a class.

</details>

<details>
<summary>
Summary spanning lines
</summary>

Body of the multi-line summary.

</details>

A paragraph with inline <details><summary>inline</summary>content</details> stays inline.

<details>
<summary>Malformed nested inside</summary>

<details data-x="1">
<summary>Inner with attribute</summary>

Inner body.

</details>

</details>

<details>
<summary>No closing tag</summary>

Body that never closes.
