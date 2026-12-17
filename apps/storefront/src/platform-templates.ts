/**
 * The platform's own pages, outside any store's theme: an unknown address (P3-02), and a
 * store that cannot be read right now (P3-03). A store's own not-found page is its theme's.
 * @module storefront
 */

/** Layout shared by the platform pages; `page_title` and the `content` block fill it. */
const LAYOUT = `<!doctype html>
<html lang="{{ locale }}" dir="{{ dir }}">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="robots" content="noindex">
    <title>{{ page_title }}</title>
  </head>
  <body>
    <main>{% block content %}{% endblock %}</main>
  </body>
</html>
`;

/**
 * A page with a heading and one paragraph.
 *
 * @param titleKey - The heading's message key.
 * @param bodyKey - The paragraph's message key.
 * @returns The page's Liquid source, on the shared layout.
 */
const buildMessagePage = (titleKey: string, bodyKey: string) => `{% layout 'layout' %}
{% block content %}
<h1>{{ '${titleKey}' | t }}</h1>
<p>{{ '${bodyKey}' | t }}</p>
{% endblock %}
`;

/** The platform templates by name. */
export const PLATFORM_TEMPLATES: Readonly<Record<string, string>> = {
  'layout.liquid': LAYOUT,
  'pages/not-found.liquid': buildMessagePage(
    'storefront.notFound.title',
    'storefront.notFound.body',
  ),
  'pages/unavailable.liquid': buildMessagePage(
    'storefront.unavailable.title',
    'storefront.unavailable.body',
  ),
};
