# `adapters`

The implementations of the ports, and the HTTP routes that call the use cases, in one folder for each external system. It may import `application` and `domain`; `http` and `persistence` do not import each other.
